import { useState } from 'react';
import { Bot, Check, Copy, FileCode2, User } from 'lucide-react';
import { formatProjectDateTime } from '../../utils/projectHelpers';

function renderInlineFormatting(text, keyPrefix) {
  const parts = [];
  const regex = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let lastIndex = 0;
  let match;
  let idx = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code
          key={`${keyPrefix}-c-${idx++}`}
          className="rounded border border-slate-700/70 bg-slate-900/90 px-1.5 py-0.5 font-mono text-[11px] text-cyan-200"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong
          key={`${keyPrefix}-b-${idx++}`}
          className="font-semibold text-slate-100"
        >
          {token.slice(2, -2)}
        </strong>
      );
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return parts;
}

function CodeBlock({ language, code }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-slate-800 bg-[#050914]">
      <div className="flex items-center justify-between border-b border-slate-800/80 bg-[#0a1122] px-3.5 py-2">
        <span className="font-mono text-[11px] text-slate-400">
          {language || 'code'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#0f172a] px-2.5 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:border-blue-400/45 hover:text-white"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3 text-slate-400" aria-hidden="true" />
              <span>Copy Code</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 font-mono text-[11.5px] leading-relaxed text-slate-200">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function RichResponseContent({ content }) {
  const segments = [];
  const fenceRegex = /```([A-Za-z0-9_+-]*)\n?([\s\S]*?)```/g;
  let lastIndex = 0;
  let match;
  let segIdx = 0;

  while ((match = fenceRegex.exec(content)) !== null) {
    if (match.index > lastIndex) {
      segments.push({
        type: 'text',
        value: content.slice(lastIndex, match.index),
        key: `t-${segIdx++}`,
      });
    }
    segments.push({
      type: 'code',
      language: match[1] || '',
      value: match[2].replace(/\n$/, ''),
      key: `code-${segIdx++}`,
    });
    lastIndex = fenceRegex.lastIndex;
  }

  if (lastIndex < content.length) {
    segments.push({
      type: 'text',
      value: content.slice(lastIndex),
      key: `t-${segIdx++}`,
    });
  }

  return (
    <div className="space-y-2 text-xs leading-relaxed text-slate-300">
      {segments.map((seg) => {
        if (seg.type === 'code') {
          return (
            <CodeBlock
              key={seg.key}
              language={seg.language}
              code={seg.value}
            />
          );
        }

        const lines = seg.value.split('\n');
        return (
          <div key={seg.key} className="space-y-1.5">
            {lines.map((line, lineIdx) => {
              const trimmed = line.trim();
              if (!trimmed) return null;

              if (trimmed.startsWith('### ')) {
                return (
                  <h5
                    key={`${seg.key}-h3-${lineIdx}`}
                    className="pt-2 text-xs font-semibold text-cyan-200"
                  >
                    {renderInlineFormatting(trimmed.slice(4), `${seg.key}-${lineIdx}`)}
                  </h5>
                );
              }
              if (trimmed.startsWith('## ') || trimmed.startsWith('# ')) {
                const headingText = trimmed.replace(/^#{1,3}\s+/, '');
                return (
                  <h4
                    key={`${seg.key}-h2-${lineIdx}`}
                    className="pt-2 text-sm font-semibold text-slate-100"
                  >
                    {renderInlineFormatting(headingText, `${seg.key}-${lineIdx}`)}
                  </h4>
                );
              }
              if (/^[-*]\s+/.test(trimmed)) {
                return (
                  <div
                    key={`${seg.key}-li-${lineIdx}`}
                    className="flex items-start gap-2 pl-1.5"
                  >
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-blue-400" />
                    <span>
                      {renderInlineFormatting(
                        trimmed.replace(/^[-*]\s+/, ''),
                        `${seg.key}-${lineIdx}`
                      )}
                    </span>
                  </div>
                );
              }
              if (/^\d+\.\s+/.test(trimmed)) {
                const numMatch = trimmed.match(/^(\d+\.)\s+(.*)$/);
                return (
                  <div
                    key={`${seg.key}-ol-${lineIdx}`}
                    className="flex items-start gap-2 pl-1.5"
                  >
                    <span className="shrink-0 font-mono text-[11px] font-semibold text-violet-300">
                      {numMatch[1]}
                    </span>
                    <span>
                      {renderInlineFormatting(
                        numMatch[2],
                        `${seg.key}-${lineIdx}`
                      )}
                    </span>
                  </div>
                );
              }
              return (
                <p key={`${seg.key}-p-${lineIdx}`}>
                  {renderInlineFormatting(trimmed, `${seg.key}-${lineIdx}`)}
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

export default function CopilotMessageView({ message, modeLabel }) {
  const isUser = message.role === 'user';
  const contextFiles = Array.isArray(message.context_files)
    ? message.context_files
    : [];

  return (
    <div
      className={`rounded-2xl border p-4 sm:p-5 ${
        isUser
          ? 'border-blue-500/25 bg-[#0e1932]/80'
          : 'ff-glass-card border-slate-800/85'
      }`}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div
            className={`flex h-7 w-7 items-center justify-center rounded-lg border ${
              isUser
                ? 'border-blue-400/35 bg-blue-500/15 text-blue-300'
                : 'border-violet-400/35 bg-violet-500/15 text-violet-300'
            }`}
          >
            {isUser ? (
              <User className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Bot className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </div>
          <span className="text-xs font-semibold text-slate-100">
            {isUser ? 'Developer' : 'ForgeFlow Copilot'}
          </span>
          {modeLabel && (
            <span className="rounded-full border border-slate-700/80 bg-slate-900/80 px-2 py-0.5 text-[10px] font-medium text-cyan-200">
              {modeLabel}
            </span>
          )}
          {!isUser && message.model_name && (
            <span className="rounded-md border border-violet-400/25 bg-violet-500/10 px-2 py-0.5 font-mono text-[10px] text-violet-200">
              {message.model_name}
            </span>
          )}
        </div>

        <span className="text-[11px] text-slate-500">
          {formatProjectDateTime(message.created_at)}
        </span>
      </div>

      {isUser ? (
        <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-200">
          {message.content}
        </p>
      ) : (
        <RichResponseContent content={message.content} />
      )}

      {!isUser && contextFiles.length > 0 && (
        <div className="mt-4 border-t border-slate-800/80 pt-3">
          <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-slate-400">
            Context used
          </p>
          <ul className="flex flex-wrap gap-1.5">
            {contextFiles.map((ctx, idx) => (
              <li
                key={`${ctx.file_path}-${ctx.start_line}-${idx}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-400/20 bg-[#080e1f] px-2.5 py-1 font-mono text-[11px] text-cyan-200"
              >
                <FileCode2 className="h-3 w-3 text-blue-300" aria-hidden="true" />
                <span>{ctx.file_path}</span>
                {ctx.start_line && (
                  <span className="text-slate-400">
                    ({ctx.start_line}–{ctx.end_line})
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
