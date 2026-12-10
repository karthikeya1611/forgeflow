import pool, { query } from '../db/pool.js';
import { AppError } from '../middleware/errorHandler.js';
import { sendChatCompletion } from './aiProviderService.js';
import {
  redactSecrets,
  retrieveProjectContext,
} from './codeRetrievalService.js';

const RECENT_HISTORY_WINDOW = 8;

const MODE_INSTRUCTIONS = {
  general_chat: `Mode: GENERAL AI PROGRAMMING ASSISTANT.
Help the developer with general computer science, programming languages, APIs, algorithms, debugging, architecture concepts, and code snippets:
1. Give an accurate, direct, well-structured explanation or solution.
2. Include concise runnable or illustrative code examples when helpful.
3. Highlight important edge cases, trade-offs, or common pitfalls.
4. If the user pasted a snippet or error message, analyze only what they provided — do not claim access to repository files unless source snippets were actually retrieved.`,

  explain_code: `Mode: CODE EXPLANATION.
Explain the provided code snippet or retrieved code clearly using these structured sections:
1. Purpose of the function/module
2. How it works step-by-step
3. Important variables and data structures
4. Function calls & dependencies
5. Inputs and outputs
6. Potential limitations or edge cases`,

  project_qa: `Mode: PROJECT QUESTION ANSWERING.
Answer the developer's question strictly from the retrieved project snippets.
- Cite exact file paths and line numbers from the provided context.
- If the retrieved context does not contain enough evidence to verify the answer, explicitly state that it cannot be verified from the uploaded source files.
- Never invent file names, routes, or functions.`,

  explain_bug: `Mode: BUG EXPLANATION.
Analyze the selected Semgrep static analysis finding (or described bug pattern) honestly:
1. What the detected pattern means
2. Why it may be problematic
3. Possible consequences
4. Under what conditions it becomes risky
5. How a developer can investigate and verify it
Remember: Semgrep findings are potential issues, not proof of an exploitable vulnerability.`,

  suggest_fix: `Mode: FIX SUGGESTIONS.
Based on the selected finding or code snippet:
1. Briefly explain the issue
2. Suggest a safer implementation approach
3. Show the suggested corrected code in a separate fenced code block (keep it separate from original code; ForgeFlow never modifies files automatically)
4. Explain what changed and why
5. Note any compatibility or API-contract considerations`,

  generate_tests: `Mode: UNIT TEST GENERATION.
Generate practical unit test examples grounded in the retrieved code:
1. Identify the function's intended behaviour
2. Cover normal cases, boundary cases, invalid inputs, and error conditions
3. Use the project's detected language and test framework when identifiable from context (or clearly state the chosen framework if none is specified)
4. Do not claim tests were executed.`,

  generate_docs: `Mode: DOCUMENTATION GENERATION.
Generate developer-ready documentation strictly grounded in the retrieved code:
1. Function/module summary
2. Parameter descriptions
3. Return value descriptions
4. Usage examples
5. Inline doc comments (JSDoc/docstring/Doxygen as appropriate) and README-ready notes
Do not invent unsupported behaviour.`,
};

const GENERAL_SYSTEM_PROMPT = `You are ForgeFlow AI Copilot, an engineering assistant inside a developer workspace.
Rules you must follow:
- Answer general programming, debugging, architecture, testing, and documentation questions clearly and accurately.
- If the developer pasted a code snippet or error trace, base your analysis directly on what they shared.
- Do not claim to read files or symbols from a repository unless retrieved project files are provided in context.
- Never claim tests were executed when you did not run them.
- Never present static analysis or ML predictions as proof of exploitability or guaranteed security.`;

const PROJECT_SYSTEM_PROMPT = `You are ForgeFlow AI Copilot, an engineering assistant inside a developer workspace.
Rules you must follow:
- Ground every claim about the codebase in the provided retrieved source-code snippets, Semgrep findings, or user-submitted snippet.
- Clearly distinguish verified facts from assumptions or general best practices.
- Reference exact file paths and line ranges when citing retrieved code.
- Never claim a file, symbol, or endpoint exists unless it appears in the provided context.
- If context is missing or insufficient, clearly say the answer cannot be verified from the uploaded source files.
- Never present static analysis or ML risk predictions as proof of exploitability or guaranteed security.
- Never instruct automatic edits; present suggested code separately for developer review.`;

function formatRetrievedContextBlock(retrieval, uploadMeta) {
  if (!retrieval || retrieval.chunks.length === 0) {
    return 'No matching source-code snippets were retrieved from the uploaded codebase.';
  }

  const header = uploadMeta
    ? `Uploaded archive: ${uploadMeta.original_filename} (${uploadMeta.supported_files} extracted files)\n`
    : '';

  const formattedChunks = retrieval.chunks.map(
    (chunk) =>
      `--- File: ${chunk.file_path} (lines ${chunk.start_line}-${chunk.end_line}) ---\n${chunk.content}`
  );

  return `${header}${formattedChunks.join('\n\n')}`;
}

function formatFindingBlock(finding) {
  if (!finding) return '';
  return [
    'Selected Semgrep Finding:',
    `- Title: ${finding.title}`,
    `- Rule ID: ${finding.rule_id}`,
    `- Severity: ${finding.severity} (original: ${finding.original_severity || finding.severity})`,
    `- File: ${finding.file_path} (lines ${finding.start_line}-${finding.end_line})`,
    `- Message: ${finding.message}`,
    finding.code_snippet
      ? `- Snippet:\n\`\`\`\n${redactSecrets(finding.code_snippet)}\n\`\`\``
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function deriveConversationTitle(rawMessage) {
  const cleaned = String(rawMessage || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'New Conversation';
  return cleaned.length > 72 ? `${cleaned.slice(0, 69)}...` : cleaned;
}

export async function createConversation({ projectId = null, title }) {
  let normalizedProjectId = null;
  if (projectId !== null && projectId !== undefined) {
    const projRes = await query('SELECT id FROM projects WHERE id = $1', [
      projectId,
    ]);
    if (projRes.rowCount === 0) {
      throw new AppError('Project not found.', 404);
    }
    normalizedProjectId = projectId;
  }

  const cleanTitle = (title && title.trim()) || 'New Conversation';
  const result = await query(
    `
      INSERT INTO copilot_conversations (project_id, title)
      VALUES ($1, $2)
      RETURNING id, project_id, title, created_at, updated_at
    `,
    [normalizedProjectId, cleanTitle.slice(0, 200)]
  );

  return result.rows[0];
}

export async function listGeneralConversations() {
  const result = await query(
    `
      SELECT
        cc.id,
        cc.project_id,
        cc.title,
        cc.created_at,
        cc.updated_at,
        COUNT(cm.id)::int AS message_count
      FROM copilot_conversations cc
      LEFT JOIN copilot_messages cm ON cm.conversation_id = cc.id
      WHERE cc.project_id IS NULL
      GROUP BY cc.id
      ORDER BY cc.updated_at DESC, cc.id DESC
    `
  );

  return result.rows;
}

export async function listProjectConversations(projectId) {
  const projRes = await query('SELECT id FROM projects WHERE id = $1', [
    projectId,
  ]);
  if (projRes.rowCount === 0) {
    throw new AppError('Project not found.', 404);
  }

  const result = await query(
    `
      SELECT
        cc.id,
        cc.project_id,
        cc.title,
        cc.created_at,
        cc.updated_at,
        COUNT(cm.id)::int AS message_count
      FROM copilot_conversations cc
      LEFT JOIN copilot_messages cm ON cm.conversation_id = cc.id
      WHERE cc.project_id = $1
      GROUP BY cc.id
      ORDER BY cc.updated_at DESC, cc.id DESC
    `,
    [projectId]
  );

  return result.rows;
}

export async function getConversationById(conversationId) {
  const result = await query(
    `
      SELECT id, project_id, title, created_at, updated_at
      FROM copilot_conversations
      WHERE id = $1
    `,
    [conversationId]
  );

  if (result.rowCount === 0) {
    throw new AppError('Conversation not found.', 404);
  }

  return result.rows[0];
}

export async function getConversationMessages(conversationId) {
  await getConversationById(conversationId);

  const result = await query(
    `
      SELECT
        id,
        conversation_id,
        role,
        content,
        mode,
        model_name,
        context_files,
        created_at
      FROM copilot_messages
      WHERE conversation_id = $1
      ORDER BY created_at ASC, id ASC
    `,
    [conversationId]
  );

  return result.rows;
}

export async function deleteConversation(conversationId) {
  const result = await query(
    `DELETE FROM copilot_conversations WHERE id = $1 RETURNING id`,
    [conversationId]
  );

  if (result.rowCount === 0) {
    throw new AppError('Conversation not found.', 404);
  }

  return { id: result.rows[0].id };
}

async function resolveUploadForProject(projectId, uploadId) {
  if (uploadId !== null && uploadId !== undefined) {
    const res = await query(
      `
        SELECT id, project_id, original_filename, storage_directory, supported_files, detected_languages
        FROM code_uploads
        WHERE id = $1
      `,
      [uploadId]
    );
    if (res.rowCount === 0) {
      throw new AppError('Code upload not found.', 404);
    }
    if (res.rows[0].project_id !== projectId) {
      throw new AppError(
        'Selected code upload does not belong to this project.',
        400
      );
    }
    return res.rows[0];
  }

  const latestRes = await query(
    `
      SELECT id, project_id, original_filename, storage_directory, supported_files, detected_languages
      FROM code_uploads
      WHERE project_id = $1 AND upload_status = 'uploaded'
      ORDER BY created_at DESC, id DESC
      LIMIT 1
    `,
    [projectId]
  );

  return latestRes.rowCount > 0 ? latestRes.rows[0] : null;
}

async function resolveFindingForProject(projectId, findingId) {
  if (findingId === null || findingId === undefined) return null;

  const res = await query(
    `
      SELECT
        af.id,
        af.rule_id,
        af.title,
        af.message,
        af.severity,
        af.original_severity,
        af.file_path,
        af.start_line,
        af.end_line,
        af.code_snippet,
        ar.project_id
      FROM analysis_findings af
      JOIN analysis_runs ar ON ar.id = af.analysis_run_id
      WHERE af.id = $1
    `,
    [findingId]
  );

  if (res.rowCount === 0) {
    throw new AppError('Semgrep finding not found.', 404);
  }

  if (res.rows[0].project_id !== projectId) {
    throw new AppError(
      'Selected Semgrep finding does not belong to this project.',
      400
    );
  }

  return res.rows[0];
}

export async function sendCopilotMessage({
  conversationId,
  mode,
  message,
  uploadId = null,
  selectedCode = null,
  findingId = null,
  chatCompletionImpl = sendChatCompletion,
}) {
  const conversation = await getConversationById(conversationId);
  const projectId = conversation.project_id;
  const isGeneralConversation = projectId === null || projectId === undefined;

  if (isGeneralConversation) {
    if (mode === 'project_qa') {
      throw new AppError(
        'Ask Project mode requires a selected project with an uploaded codebase. Switch to General AI or select a project with a ZIP upload.',
        400
      );
    }
    if (uploadId !== null && uploadId !== undefined) {
      throw new AppError(
        'upload_id cannot be used with a General AI conversation.',
        400
      );
    }
    if (findingId !== null && findingId !== undefined) {
      throw new AppError(
        'finding_id cannot be used with a General AI conversation.',
        400
      );
    }
  }

  const [uploadRecord, findingRecord, historyRes] = await Promise.all([
    isGeneralConversation
      ? Promise.resolve(null)
      : resolveUploadForProject(projectId, uploadId),
    isGeneralConversation
      ? Promise.resolve(null)
      : resolveFindingForProject(projectId, findingId),
    query(
      `
        SELECT role, content
        FROM copilot_messages
        WHERE conversation_id = $1
        ORDER BY created_at DESC, id DESC
        LIMIT $2
      `,
      [conversationId, RECENT_HISTORY_WINDOW]
    ),
  ]);

  if (!isGeneralConversation && mode === 'project_qa' && !uploadRecord) {
    throw new AppError(
      'Ask Project mode requires an uploaded codebase ZIP archive for this project. Upload a ZIP archive in Code Intelligence or switch to General AI.',
      400
    );
  }

  const recentMessages = historyRes.rows.reverse();

  let retrieval = {
    chunks: [],
    contextFiles: [],
    hasRelevantContext: false,
    totalFilesScanned: 0,
  };

  if (uploadRecord) {
    const extraSearchText = [
      selectedCode || '',
      findingRecord?.file_path || '',
      findingRecord?.rule_id || '',
      findingRecord?.message || '',
    ].join(' ');

    retrieval = await retrieveProjectContext({
      storageDirectory: uploadRecord.storage_directory,
      query: message,
      extraContextText: extraSearchText,
      preferredFilePath: findingRecord?.file_path || '',
    });
  }

  const modeInstruction =
    MODE_INSTRUCTIONS[mode] ||
    (isGeneralConversation
      ? MODE_INSTRUCTIONS.general_chat
      : MODE_INSTRUCTIONS.project_qa);
  const basePrompt =
    isGeneralConversation && !uploadRecord
      ? GENERAL_SYSTEM_PROMPT
      : PROJECT_SYSTEM_PROMPT;
  const systemPrompt = `${basePrompt}\n\n${modeInstruction}`;

  const contextSections = [];
  if (!isGeneralConversation) {
    if (uploadRecord) {
      contextSections.push(
        `Retrieved Project Code Context:\n${formatRetrievedContextBlock(
          retrieval,
          uploadRecord
        )}`
      );
    } else {
      contextSections.push(
        'Project Workspace Note: No codebase ZIP archive is uploaded for this project yet. Base your answer only on the developer message, pasted snippet, or Semgrep finding below without inventing project files.'
      );
    }
  }

  if (findingRecord) {
    contextSections.push(formatFindingBlock(findingRecord));
  }

  if (selectedCode) {
    contextSections.push(
      `User-Selected Code Snippet:\n\`\`\`\n${redactSecrets(
        selectedCode
      )}\n\`\`\``
    );
  }

  const userTurnPrompt =
    contextSections.length > 0
      ? `${contextSections.join('\n\n')}\n\nDeveloper Request:\n${message}`
      : message;

  const llmMessages = [
    { role: 'system', content: systemPrompt },
    ...recentMessages.map((m) => ({
      role: m.role,
      content: m.content,
    })),
    { role: 'user', content: userTurnPrompt },
  ];

  const completion = await chatCompletionImpl({ messages: llmMessages });

  const contextFiles = retrieval.contextFiles;
  const shouldUpdateTitle =
    conversation.title === 'New Conversation' && recentMessages.length === 0;
  const nextTitle = shouldUpdateTitle
    ? deriveConversationTitle(message)
    : conversation.title;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const userMsgRes = await client.query(
      `
        INSERT INTO copilot_messages (
          conversation_id,
          role,
          content,
          mode,
          model_name,
          context_files
        )
        VALUES ($1, 'user', $2, $3, NULL, $4::jsonb)
        RETURNING id, conversation_id, role, content, mode, model_name, context_files, created_at
      `,
      [conversationId, message, mode, JSON.stringify(contextFiles)]
    );

    const assistantMsgRes = await client.query(
      `
        INSERT INTO copilot_messages (
          conversation_id,
          role,
          content,
          mode,
          model_name,
          context_files
        )
        VALUES ($1, 'assistant', $2, $3, $4, $5::jsonb)
        RETURNING id, conversation_id, role, content, mode, model_name, context_files, created_at
      `,
      [
        conversationId,
        completion.content,
        mode,
        completion.model,
        JSON.stringify(contextFiles),
      ]
    );

    const convUpdateRes = await client.query(
      `
        UPDATE copilot_conversations
        SET title = $2, updated_at = NOW()
        WHERE id = $1
        RETURNING id, project_id, title, created_at, updated_at
      `,
      [conversationId, nextTitle]
    );

    await client.query('COMMIT');

    return {
      conversation: convUpdateRes.rows[0],
      userMessage: userMsgRes.rows[0],
      assistantMessage: assistantMsgRes.rows[0],
      contextFiles,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
