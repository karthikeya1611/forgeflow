import { query } from '../db/pool.js';
import { AppError } from '../middleware/errorHandler.js';

const PROJECT_STATUS_ORDER = [
  { status: 'planning', label: 'Planning' },
  { status: 'in_progress', label: 'In Progress' },
  { status: 'completed', label: 'Completed' },
  { status: 'on_hold', label: 'On Hold' },
];

const SEVERITY_ORDER = ['ERROR', 'WARNING', 'INFO'];

const COPILOT_MODE_LABELS = {
  explain_code: 'Explain Code',
  project_qa: 'Project Q&A',
  explain_bug: 'Explain Bug',
  suggest_fix: 'Suggest Fix',
  generate_tests: 'Generate Tests',
  generate_docs: 'Generate Docs',
};

const PROBABILITY_BUCKETS = [
  { key: '0_20', label: '0-20%' },
  { key: '20_40', label: '20-40%' },
  { key: '40_60', label: '40-60%' },
  { key: '60_80', label: '60-80%' },
  { key: '80_100', label: '80-100%' },
];

function buildFilterConditions(filters, { projectCol = null, dateCol = null } = {}) {
  const clauses = [];
  const params = [];

  if (projectCol && filters.projectId !== null) {
    params.push(filters.projectId);
    clauses.push(`${projectCol} = $${params.length}`);
  }

  if (dateCol && filters.startDate) {
    params.push(filters.startDate);
    clauses.push(`${dateCol} >= $${params.length}::timestamptz`);
  }

  if (dateCol && filters.endDate) {
    params.push(filters.endDate);
    clauses.push(`${dateCol} <= $${params.length}::timestamptz`);
  }

  return {
    whereSql: clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '',
    params,
  };
}

function getBucketParam(filters) {
  return filters.bucket === 'week' ? 'week' : 'day';
}

export async function resolveFilterContext(filters) {
  const projectsRes = await query(
    `
      SELECT id, name, status, primary_language
      FROM projects
      ORDER BY updated_at DESC, id DESC
    `
  );

  let appliedProjectName = null;
  if (filters.projectId !== null) {
    const matched = projectsRes.rows.find((row) => row.id === filters.projectId);
    if (!matched) {
      throw new AppError('Project not found.', 404);
    }
    appliedProjectName = matched.name;
  }

  return {
    appliedFilters: {
      ...filters,
      appliedProjectName,
    },
    availableProjects: projectsRes.rows,
  };
}

export async function getProjectAnalytics(filters) {
  const projectOnlyFilter = buildFilterConditions(filters, {
    projectCol: 'p.id',
  });
  const createdFilter = buildFilterConditions(filters, {
    projectCol: 'p.id',
    dateCol: 'p.created_at',
  });
  const updatedFilter = buildFilterConditions(filters, {
    projectCol: 'p.id',
    dateCol: 'p.updated_at',
  });

  const bucketUnit = getBucketParam(filters);

  const [
    summaryRes,
    inRangeCreatedRes,
    inRangeUpdatedRes,
    byStatusRes,
    byLanguageRes,
    recentUpdatedRes,
    recentCreatedRes,
    createdTrendRes,
    updatedTrendRes,
  ] = await Promise.all([
    query(
      `
        SELECT
          COUNT(*)::int AS total_projects,
          COUNT(*) FILTER (WHERE p.status = 'planning')::int AS planning_projects,
          COUNT(*) FILTER (WHERE p.status = 'in_progress')::int AS active_projects,
          COUNT(*) FILTER (WHERE p.status = 'completed')::int AS completed_projects,
          COUNT(*) FILTER (WHERE p.status = 'on_hold')::int AS on_hold_projects
        FROM projects p
        ${projectOnlyFilter.whereSql}
      `,
      projectOnlyFilter.params
    ),
    query(
      `
        SELECT COUNT(*)::int AS created_in_range
        FROM projects p
        ${createdFilter.whereSql}
      `,
      createdFilter.params
    ),
    query(
      `
        SELECT COUNT(*)::int AS updated_in_range
        FROM projects p
        ${updatedFilter.whereSql}
      `,
      updatedFilter.params
    ),
    query(
      `
        SELECT p.status, COUNT(*)::int AS count
        FROM projects p
        ${projectOnlyFilter.whereSql}
        GROUP BY p.status
      `,
      projectOnlyFilter.params
    ),
    query(
      `
        SELECT
          COALESCE(NULLIF(TRIM(p.primary_language), ''), 'Unspecified') AS language,
          COUNT(*)::int AS count
        FROM projects p
        ${projectOnlyFilter.whereSql}
        GROUP BY 1
        ORDER BY count DESC, language ASC
      `,
      projectOnlyFilter.params
    ),
    query(
      `
        SELECT id, name, status, primary_language, created_at, updated_at
        FROM projects p
        ${projectOnlyFilter.whereSql}
        ORDER BY p.updated_at DESC, p.id DESC
        LIMIT 6
      `,
      projectOnlyFilter.params
    ),
    query(
      `
        SELECT id, name, status, primary_language, created_at, updated_at
        FROM projects p
        ${projectOnlyFilter.whereSql}
        ORDER BY p.created_at DESC, p.id DESC
        LIMIT 6
      `,
      projectOnlyFilter.params
    ),
    query(
      `
        SELECT
          TO_CHAR(DATE_TRUNC($1, p.created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS period,
          COUNT(*)::int AS count
        FROM projects p
        ${createdFilter.whereSql ? createdFilter.whereSql.replace(/\$(\d+)/g, (_, n) => `$${Number(n) + 1}`) : ''}
        GROUP BY 1
        ORDER BY 1 ASC
      `,
      [bucketUnit, ...createdFilter.params]
    ),
    query(
      `
        SELECT
          TO_CHAR(DATE_TRUNC($1, p.updated_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS period,
          COUNT(*)::int AS count
        FROM projects p
        ${updatedFilter.whereSql ? updatedFilter.whereSql.replace(/\$(\d+)/g, (_, n) => `$${Number(n) + 1}`) : ''}
        GROUP BY 1
        ORDER BY 1 ASC
      `,
      [bucketUnit, ...updatedFilter.params]
    ),
  ]);

  const statusMap = new Map(byStatusRes.rows.map((r) => [r.status, r.count]));
  const byStatus = PROJECT_STATUS_ORDER.map((item) => ({
    status: item.status,
    label: item.label,
    count: statusMap.get(item.status) || 0,
  }));

  const trendMap = new Map();
  for (const row of createdTrendRes.rows) {
    trendMap.set(row.period, {
      period: row.period,
      createdCount: row.count,
      updatedCount: 0,
    });
  }
  for (const row of updatedTrendRes.rows) {
    const existing = trendMap.get(row.period) || {
      period: row.period,
      createdCount: 0,
      updatedCount: 0,
    };
    existing.updatedCount = row.count;
    trendMap.set(row.period, existing);
  }
  const activityTrends = Array.from(trendMap.values()).sort((a, b) =>
    a.period.localeCompare(b.period)
  );

  const s = summaryRes.rows[0] || {};
  return {
    summary: {
      totalProjects: s.total_projects || 0,
      planningProjects: s.planning_projects || 0,
      activeProjects: s.active_projects || 0,
      completedProjects: s.completed_projects || 0,
      onHoldProjects: s.on_hold_projects || 0,
      createdInRange: inRangeCreatedRes.rows[0]?.created_in_range || 0,
      updatedInRange: inRangeUpdatedRes.rows[0]?.updated_in_range || 0,
    },
    byStatus,
    byLanguage: byLanguageRes.rows,
    recentProjects: recentUpdatedRes.rows,
    recentlyCreatedProjects: recentCreatedRes.rows,
    activityTrends,
  };
}

export async function getCodeIntelligenceAnalytics(filters) {
  const uploadFilter = buildFilterConditions(filters, {
    projectCol: 'cu.project_id',
    dateCol: 'cu.created_at',
  });
  const runFilter = buildFilterConditions(filters, {
    projectCol: 'ar.project_id',
    dateCol: 'ar.created_at',
  });
  const bucketUnit = getBucketParam(filters);
  const shiftRunWhere = runFilter.whereSql
    ? runFilter.whereSql.replace(/\$(\d+)/g, (_, n) => `$${Number(n) + 1}`)
    : '';

  const [
    uploadsRes,
    runsSummaryRes,
    severityRes,
    categoryRes,
    languageRes,
    trendsRes,
    recentScansRes,
  ] = await Promise.all([
    query(
      `
        SELECT
          COUNT(*)::int AS total_uploads,
          COALESCE(SUM(cu.supported_files), 0)::int AS total_supported_files
        FROM code_uploads cu
        ${uploadFilter.whereSql}
      `,
      uploadFilter.params
    ),
    query(
      `
        SELECT
          COUNT(*)::int AS total_scans,
          COUNT(*) FILTER (WHERE ar.status = 'completed')::int AS completed_scans,
          COUNT(*) FILTER (WHERE ar.status = 'failed')::int AS failed_scans,
          COUNT(*) FILTER (WHERE ar.status IN ('pending', 'running'))::int AS in_progress_scans,
          COALESCE(SUM(ar.total_findings) FILTER (WHERE ar.status = 'completed'), 0)::int AS total_findings,
          COALESCE(SUM(ar.error_findings) FILTER (WHERE ar.status = 'completed'), 0)::int AS error_findings,
          COALESCE(SUM(ar.warning_findings) FILTER (WHERE ar.status = 'completed'), 0)::int AS warning_findings,
          COALESCE(SUM(ar.info_findings) FILTER (WHERE ar.status = 'completed'), 0)::int AS info_findings,
          COALESCE(
            ROUND(AVG(ar.total_findings) FILTER (WHERE ar.status = 'completed'), 2)::float,
            0
          ) AS avg_findings_per_scan
        FROM analysis_runs ar
        ${runFilter.whereSql}
      `,
      runFilter.params
    ),
    query(
      `
        SELECT
          af.severity,
          COUNT(*)::int AS count
        FROM analysis_findings af
        INNER JOIN analysis_runs ar ON ar.id = af.analysis_run_id
        ${runFilter.whereSql}
        GROUP BY af.severity
      `,
      runFilter.params
    ),
    query(
      `
        SELECT
          COALESCE(
            NULLIF(TRIM(af.category), ''),
            NULLIF(SPLIT_PART(af.rule_id, '.', 1), ''),
            'general'
          ) AS category,
          COUNT(*)::int AS count,
          COUNT(*) FILTER (WHERE af.severity = 'ERROR')::int AS error_count,
          COUNT(*) FILTER (WHERE af.severity = 'WARNING')::int AS warning_count,
          COUNT(*) FILTER (WHERE af.severity = 'INFO')::int AS info_count
        FROM analysis_findings af
        INNER JOIN analysis_runs ar ON ar.id = af.analysis_run_id
        ${runFilter.whereSql}
        GROUP BY 1
        ORDER BY count DESC, category ASC
        LIMIT 10
      `,
      runFilter.params
    ),
    query(
      `
        SELECT
          CASE
            WHEN LOWER(af.file_path) ~ '\\.(js|mjs|cjs|jsx)$' THEN 'JavaScript'
            WHEN LOWER(af.file_path) ~ '\\.(ts|tsx)$' THEN 'TypeScript'
            WHEN LOWER(af.file_path) ~ '\\.py$' THEN 'Python'
            WHEN LOWER(af.file_path) ~ '\\.(c|h)$' THEN 'C'
            WHEN LOWER(af.file_path) ~ '\\.(cpp|cc|cxx|hpp)$' THEN 'C++'
            WHEN LOWER(af.file_path) ~ '\\.java$' THEN 'Java'
            WHEN LOWER(af.file_path) ~ '\\.go$' THEN 'Go'
            WHEN LOWER(af.file_path) ~ '\\.rs$' THEN 'Rust'
            WHEN LOWER(af.file_path) ~ '\\.sql$' THEN 'SQL'
            WHEN LOWER(af.file_path) ~ '\\.(html|htm|css|scss)$' THEN 'HTML/CSS'
            ELSE 'Other'
          END AS language,
          COUNT(*)::int AS count,
          COUNT(*) FILTER (WHERE af.severity = 'ERROR')::int AS error_count,
          COUNT(*) FILTER (WHERE af.severity = 'WARNING')::int AS warning_count,
          COUNT(*) FILTER (WHERE af.severity = 'INFO')::int AS info_count
        FROM analysis_findings af
        INNER JOIN analysis_runs ar ON ar.id = af.analysis_run_id
        ${runFilter.whereSql}
        GROUP BY 1
        ORDER BY count DESC, language ASC
      `,
      runFilter.params
    ),
    query(
      `
        SELECT
          TO_CHAR(DATE_TRUNC($1, ar.created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS period,
          COUNT(*)::int AS scan_count,
          COUNT(*) FILTER (WHERE ar.status = 'completed')::int AS completed_scans,
          COUNT(*) FILTER (WHERE ar.status = 'failed')::int AS failed_scans,
          COALESCE(SUM(ar.total_findings) FILTER (WHERE ar.status = 'completed'), 0)::int AS findings_count,
          COALESCE(SUM(ar.error_findings) FILTER (WHERE ar.status = 'completed'), 0)::int AS error_findings
        FROM analysis_runs ar
        ${shiftRunWhere}
        GROUP BY 1
        ORDER BY 1 ASC
      `,
      [bucketUnit, ...runFilter.params]
    ),
    query(
      `
        SELECT
          ar.id,
          ar.project_id,
          p.name AS project_name,
          cu.original_filename,
          ar.status,
          ar.scanner_name,
          ar.scanner_version,
          ar.total_findings,
          ar.error_findings,
          ar.warning_findings,
          ar.info_findings,
          ar.created_at,
          ar.completed_at
        FROM analysis_runs ar
        INNER JOIN projects p ON p.id = ar.project_id
        LEFT JOIN code_uploads cu ON cu.id = ar.upload_id
        ${runFilter.whereSql}
        ORDER BY ar.created_at DESC, ar.id DESC
        LIMIT 8
      `,
      runFilter.params
    ),
  ]);

  const severityMap = new Map(severityRes.rows.map((r) => [r.severity, r.count]));
  const findingsBySeverity = SEVERITY_ORDER.map((severity) => ({
    severity,
    count: severityMap.get(severity) || 0,
  }));

  const rs = runsSummaryRes.rows[0] || {};
  const us = uploadsRes.rows[0] || {};

  return {
    summary: {
      totalUploads: us.total_uploads || 0,
      totalSupportedFiles: us.total_supported_files || 0,
      totalScans: rs.total_scans || 0,
      completedScans: rs.completed_scans || 0,
      failedScans: rs.failed_scans || 0,
      inProgressScans: rs.in_progress_scans || 0,
      totalFindings: rs.total_findings || 0,
      errorFindings: rs.error_findings || 0,
      warningFindings: rs.warning_findings || 0,
      infoFindings: rs.info_findings || 0,
      avgFindingsPerScan: rs.avg_findings_per_scan || 0,
    },
    findingsBySeverity,
    findingsByCategory: categoryRes.rows,
    findingsByLanguage: languageRes.rows,
    scanTrends: trendsRes.rows.map((row) => ({
      period: row.period,
      scanCount: row.scan_count,
      completedScans: row.completed_scans,
      failedScans: row.failed_scans,
      findingsCount: row.findings_count,
      errorFindings: row.error_findings,
    })),
    recentScans: recentScansRes.rows,
  };
}

export async function getMlAnalytics(filters) {
  const mlFilter = buildFilterConditions(filters, {
    projectCol: 'mp.project_id',
    dateCol: 'mp.created_at',
  });
  const bucketUnit = getBucketParam(filters);
  const shiftMlWhere = mlFilter.whereSql
    ? mlFilter.whereSql.replace(/\$(\d+)/g, (_, n) => `$${Number(n) + 1}`)
    : '';

  const [
    summaryRes,
    bucketsRes,
    trendsRes,
    projectStatsRes,
    recentRes,
  ] = await Promise.all([
    query(
      `
        SELECT
          COUNT(*)::int AS total_predictions,
          COUNT(*) FILTER (WHERE mp.predicted_label = 'secure')::int AS secure_count,
          COUNT(*) FILTER (WHERE mp.predicted_label = 'potentially_insecure')::int AS potentially_insecure_count,
          COUNT(*) FILTER (WHERE mp.project_id IS NULL)::int AS unassigned_predictions,
          COUNT(*) FILTER (WHERE mp.insecure_probability >= 0.75)::int AS high_probability_count,
          COALESCE(ROUND(AVG(mp.insecure_probability)::numeric, 4)::float, 0) AS avg_insecure_probability
        FROM ml_predictions mp
        ${mlFilter.whereSql}
      `,
      mlFilter.params
    ),
    query(
      `
        SELECT
          CASE
            WHEN mp.insecure_probability < 0.2 THEN '0_20'
            WHEN mp.insecure_probability < 0.4 THEN '20_40'
            WHEN mp.insecure_probability < 0.6 THEN '40_60'
            WHEN mp.insecure_probability < 0.8 THEN '60_80'
            ELSE '80_100'
          END AS bucket_key,
          COUNT(*)::int AS count
        FROM ml_predictions mp
        ${mlFilter.whereSql}
        GROUP BY 1
      `,
      mlFilter.params
    ),
    query(
      `
        SELECT
          TO_CHAR(DATE_TRUNC($1, mp.created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS period,
          COUNT(*)::int AS total_predictions,
          COUNT(*) FILTER (WHERE mp.predicted_label = 'secure')::int AS secure_count,
          COUNT(*) FILTER (WHERE mp.predicted_label = 'potentially_insecure')::int AS potentially_insecure_count,
          COALESCE(ROUND(AVG(mp.insecure_probability)::numeric, 4)::float, 0) AS avg_insecure_probability
        FROM ml_predictions mp
        ${shiftMlWhere}
        GROUP BY 1
        ORDER BY 1 ASC
      `,
      [bucketUnit, ...mlFilter.params]
    ),
    query(
      `
        SELECT
          mp.project_id,
          COALESCE(p.name, 'Standalone (No Project)') AS project_name,
          COUNT(*)::int AS total_predictions,
          COUNT(*) FILTER (WHERE mp.predicted_label = 'secure')::int AS secure_count,
          COUNT(*) FILTER (WHERE mp.predicted_label = 'potentially_insecure')::int AS potentially_insecure_count,
          COALESCE(ROUND(AVG(mp.insecure_probability)::numeric, 4)::float, 0) AS avg_insecure_probability,
          MAX(mp.created_at) AS last_predicted_at
        FROM ml_predictions mp
        LEFT JOIN projects p ON p.id = mp.project_id
        ${mlFilter.whereSql}
        GROUP BY mp.project_id, p.name
        ORDER BY total_predictions DESC, last_predicted_at DESC
      `,
      mlFilter.params
    ),
    query(
      `
        SELECT
          mp.id,
          mp.project_id,
          p.name AS project_name,
          mp.predicted_label,
          mp.secure_probability,
          mp.insecure_probability,
          mp.model_version,
          mp.created_at
        FROM ml_predictions mp
        LEFT JOIN projects p ON p.id = mp.project_id
        ${mlFilter.whereSql}
        ORDER BY mp.created_at DESC, mp.id DESC
        LIMIT 8
      `,
      mlFilter.params
    ),
  ]);

  const bucketMap = new Map(bucketsRes.rows.map((r) => [r.bucket_key, r.count]));
  const probabilityDistribution = PROBABILITY_BUCKETS.map((b) => ({
    key: b.key,
    label: b.label,
    count: bucketMap.get(b.key) || 0,
  }));

  const s = summaryRes.rows[0] || {};
  return {
    isProbabilisticEstimate: true,
    disclaimer:
      'ML predictions are probabilistic risk scores generated by the TF-IDF + Logistic Regression model on C functions. They indicate statistical similarity to training patterns and are not confirmed security vulnerabilities.',
    summary: {
      totalPredictions: s.total_predictions || 0,
      secureCount: s.secure_count || 0,
      potentiallyInsecureCount: s.potentially_insecure_count || 0,
      unassignedPredictions: s.unassigned_predictions || 0,
      highProbabilityCount: s.high_probability_count || 0,
      avgInsecureProbability: s.avg_insecure_probability || 0,
    },
    labelDistribution: [
      {
        label: 'secure',
        displayLabel: 'Predicted Secure',
        count: s.secure_count || 0,
      },
      {
        label: 'potentially_insecure',
        displayLabel: 'Potentially Insecure (ML)',
        count: s.potentially_insecure_count || 0,
      },
    ],
    probabilityDistribution,
    trends: trendsRes.rows.map((row) => ({
      period: row.period,
      totalPredictions: row.total_predictions,
      secureCount: row.secure_count,
      potentiallyInsecureCount: row.potentially_insecure_count,
      avgInsecureProbability: row.avg_insecure_probability,
    })),
    projectStats: projectStatsRes.rows,
    recentPredictions: recentRes.rows,
  };
}

export async function getCopilotAnalytics(filters) {
  const convFilter = buildFilterConditions(filters, {
    projectCol: 'cc.project_id',
    dateCol: 'cc.created_at',
  });
  const msgFilter = buildFilterConditions(filters, {
    projectCol: 'cc.project_id',
    dateCol: 'cm.created_at',
  });
  const bucketUnit = getBucketParam(filters);
  const shiftConvWhere = convFilter.whereSql
    ? convFilter.whereSql.replace(/\$(\d+)/g, (_, n) => `$${Number(n) + 1}`)
    : '';
  const shiftMsgWhere = msgFilter.whereSql
    ? msgFilter.whereSql.replace(/\$(\d+)/g, (_, n) => `$${Number(n) + 1}`)
    : '';

  const [
    convSummaryRes,
    msgSummaryRes,
    emptyConvRes,
    byModeRes,
    convTrendRes,
    msgTrendRes,
    recentActivityRes,
  ] = await Promise.all([
    query(
      `
        SELECT COUNT(*)::int AS total_conversations
        FROM copilot_conversations cc
        ${convFilter.whereSql}
      `,
      convFilter.params
    ),
    query(
      `
        SELECT
          COUNT(*)::int AS total_messages,
          COUNT(*) FILTER (WHERE cm.role = 'user')::int AS user_messages,
          COUNT(*) FILTER (WHERE cm.role = 'assistant')::int AS assistant_messages,
          COUNT(DISTINCT cm.conversation_id)::int AS active_conversations,
          COUNT(DISTINCT NULLIF(TRIM(cm.model_name), ''))::int AS distinct_models
        FROM copilot_messages cm
        INNER JOIN copilot_conversations cc ON cc.id = cm.conversation_id
        ${msgFilter.whereSql}
      `,
      msgFilter.params
    ),
    query(
      `
        SELECT COUNT(*)::int AS empty_conversations
        FROM copilot_conversations cc
        ${convFilter.whereSql ? `${convFilter.whereSql} AND` : 'WHERE'}
        NOT EXISTS (
          SELECT 1 FROM copilot_messages cm WHERE cm.conversation_id = cc.id
        )
      `,
      convFilter.params
    ),
    query(
      `
        SELECT
          cm.mode,
          COUNT(DISTINCT cm.conversation_id)::int AS conversation_count,
          COUNT(*)::int AS message_count,
          COUNT(*) FILTER (WHERE cm.role = 'user')::int AS user_turn_count
        FROM copilot_messages cm
        INNER JOIN copilot_conversations cc ON cc.id = cm.conversation_id
        ${msgFilter.whereSql}
        GROUP BY cm.mode
        ORDER BY conversation_count DESC, message_count DESC, cm.mode ASC
      `,
      msgFilter.params
    ),
    query(
      `
        SELECT
          TO_CHAR(DATE_TRUNC($1, cc.created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS period,
          COUNT(*)::int AS conversations_started
        FROM copilot_conversations cc
        ${shiftConvWhere}
        GROUP BY 1
        ORDER BY 1 ASC
      `,
      [bucketUnit, ...convFilter.params]
    ),
    query(
      `
        SELECT
          TO_CHAR(DATE_TRUNC($1, cm.created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS period,
          COUNT(*)::int AS total_messages,
          COUNT(*) FILTER (WHERE cm.role = 'user')::int AS user_turns,
          COUNT(*) FILTER (WHERE cm.role = 'assistant')::int AS assistant_replies
        FROM copilot_messages cm
        INNER JOIN copilot_conversations cc ON cc.id = cm.conversation_id
        ${shiftMsgWhere}
        GROUP BY 1
        ORDER BY 1 ASC
      `,
      [bucketUnit, ...msgFilter.params]
    ),
    query(
      `
        SELECT
          cc.id AS conversation_id,
          cc.project_id,
          COALESCE(p.name, 'General AI Workspace') AS project_name,
          COUNT(cm.id)::int AS message_count,
          COUNT(cm.id) FILTER (WHERE cm.role = 'user')::int AS user_turn_count,
          (ARRAY_AGG(cm.mode ORDER BY cm.created_at DESC, cm.id DESC)
            FILTER (WHERE cm.mode IS NOT NULL))[1] AS latest_mode,
          (ARRAY_AGG(cm.model_name ORDER BY cm.created_at DESC, cm.id DESC)
            FILTER (WHERE cm.model_name IS NOT NULL))[1] AS model_name,
          cc.created_at,
          COALESCE(MAX(cm.created_at), cc.updated_at) AS last_activity_at
        FROM copilot_conversations cc
        LEFT JOIN projects p ON p.id = cc.project_id
        LEFT JOIN copilot_messages cm ON cm.conversation_id = cc.id
        ${convFilter.whereSql}
        GROUP BY cc.id, p.name
        ORDER BY last_activity_at DESC, cc.id DESC
        LIMIT 8
      `,
      convFilter.params
    ),
  ]);

  const modeMap = new Map(byModeRes.rows.map((r) => [r.mode, r]));
  const conversationsByMode = Object.entries(COPILOT_MODE_LABELS).map(
    ([mode, label]) => {
      const row = modeMap.get(mode);
      return {
        mode,
        label,
        conversationCount: row?.conversation_count || 0,
        messageCount: row?.message_count || 0,
        userTurnCount: row?.user_turn_count || 0,
      };
    }
  );

  const trendMap = new Map();
  for (const row of convTrendRes.rows) {
    trendMap.set(row.period, {
      period: row.period,
      conversationsStarted: row.conversations_started,
      totalMessages: 0,
      userTurns: 0,
      assistantReplies: 0,
    });
  }
  for (const row of msgTrendRes.rows) {
    const existing = trendMap.get(row.period) || {
      period: row.period,
      conversationsStarted: 0,
      totalMessages: 0,
      userTurns: 0,
      assistantReplies: 0,
    };
    existing.totalMessages = row.total_messages;
    existing.userTurns = row.user_turns;
    existing.assistantReplies = row.assistant_replies;
    trendMap.set(row.period, existing);
  }
  const usageTrends = Array.from(trendMap.values()).sort((a, b) =>
    a.period.localeCompare(b.period)
  );

  const cs = convSummaryRes.rows[0] || {};
  const ms = msgSummaryRes.rows[0] || {};
  return {
    privacyNotice:
      'Analytics report aggregated Copilot metadata only. API keys, source code, and conversation contents are never exposed.',
    summary: {
      totalConversations: cs.total_conversations || 0,
      activeConversations: ms.active_conversations || 0,
      emptyConversations: emptyConvRes.rows[0]?.empty_conversations || 0,
      totalMessages: ms.total_messages || 0,
      userMessages: ms.user_messages || 0,
      assistantMessages: ms.assistant_messages || 0,
      distinctModels: ms.distinct_models || 0,
    },
    conversationsByMode,
    usageTrends,
    recentActivity: recentActivityRes.rows.map((row) => ({
      conversationId: row.conversation_id,
      projectId: row.project_id,
      projectName: row.project_name,
      messageCount: row.message_count,
      userTurnCount: row.user_turn_count,
      latestMode: row.latest_mode || null,
      latestModeLabel: row.latest_mode
        ? COPILOT_MODE_LABELS[row.latest_mode] || row.latest_mode
        : 'No Messages Yet',
      modelName: row.model_name || null,
      createdAt: row.created_at,
      lastActivityAt: row.last_activity_at,
    })),
  };
}

export async function getProjectBreakdown(filters) {
  const projectFilter = buildFilterConditions(filters, {
    projectCol: 'p.id',
  });

  const dateParams = [];
  const buildDateRange = (col) => {
    const clauses = [];
    if (filters.startDate) {
      dateParams.push(filters.startDate);
      clauses.push(`${col} >= $${projectFilter.params.length + dateParams.length}::timestamptz`);
    }
    if (filters.endDate) {
      dateParams.push(filters.endDate);
      clauses.push(`${col} <= $${projectFilter.params.length + dateParams.length}::timestamptz`);
    }
    return clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  };

  const uploadsWhere = buildDateRange('created_at');
  const runsWhere = buildDateRange('created_at');
  const mlWhere = buildDateRange('created_at');
  const convWhere = buildDateRange('created_at');
  const msgWhere = buildDateRange('cm.created_at');

  const sql = `
    WITH uploads_agg AS (
      SELECT project_id, COUNT(*)::int AS upload_count
      FROM code_uploads
      ${uploadsWhere}
      GROUP BY project_id
    ),
    runs_agg AS (
      SELECT
        project_id,
        COUNT(*)::int AS scan_count,
        COUNT(*) FILTER (WHERE status = 'completed')::int AS completed_scans,
        COALESCE(SUM(total_findings) FILTER (WHERE status = 'completed'), 0)::int AS total_findings,
        COALESCE(SUM(error_findings) FILTER (WHERE status = 'completed'), 0)::int AS error_findings
      FROM analysis_runs
      ${runsWhere}
      GROUP BY project_id
    ),
    ml_agg AS (
      SELECT
        project_id,
        COUNT(*)::int AS prediction_count,
        COUNT(*) FILTER (WHERE predicted_label = 'potentially_insecure')::int AS potentially_insecure_count
      FROM ml_predictions
      ${mlWhere ? `${mlWhere} AND project_id IS NOT NULL` : 'WHERE project_id IS NOT NULL'}
      GROUP BY project_id
    ),
    conv_agg AS (
      SELECT project_id, COUNT(*)::int AS conversation_count
      FROM copilot_conversations
      ${convWhere}
      GROUP BY project_id
    ),
    msg_agg AS (
      SELECT cc.project_id, COUNT(*)::int AS message_count
      FROM copilot_messages cm
      INNER JOIN copilot_conversations cc ON cc.id = cm.conversation_id
      ${msgWhere}
      GROUP BY cc.project_id
    )
    SELECT
      p.id AS project_id,
      p.name AS project_name,
      p.status,
      p.primary_language,
      p.created_at,
      p.updated_at,
      COALESCE(ua.upload_count, 0)::int AS upload_count,
      COALESCE(ra.scan_count, 0)::int AS scan_count,
      COALESCE(ra.completed_scans, 0)::int AS completed_scans,
      COALESCE(ra.total_findings, 0)::int AS total_findings,
      COALESCE(ra.error_findings, 0)::int AS error_findings,
      COALESCE(ma.prediction_count, 0)::int AS prediction_count,
      COALESCE(ma.potentially_insecure_count, 0)::int AS potentially_insecure_count,
      COALESCE(ca.conversation_count, 0)::int AS conversation_count,
      COALESCE(msa.message_count, 0)::int AS message_count
    FROM projects p
    LEFT JOIN uploads_agg ua ON ua.project_id = p.id
    LEFT JOIN runs_agg ra ON ra.project_id = p.id
    LEFT JOIN ml_agg ma ON ma.project_id = p.id
    LEFT JOIN conv_agg ca ON ca.project_id = p.id
    LEFT JOIN msg_agg msa ON msa.project_id = p.id
    ${projectFilter.whereSql}
    ORDER BY
      (COALESCE(ra.scan_count, 0) + COALESCE(ma.prediction_count, 0) + COALESCE(ca.conversation_count, 0)) DESC,
      p.updated_at DESC
  `;

  const result = await query(sql, [...projectFilter.params, ...dateParams]);
  return result.rows;
}

export async function getRecentActivityTimeline(filters, limit = 15) {
  const safeLimit = Math.min(50, Math.max(1, Number(limit) || 15));

  const pFilter = buildFilterConditions(filters, {
    projectCol: 'p.id',
    dateCol: 'p.updated_at',
  });
  const uFilter = buildFilterConditions(filters, {
    projectCol: 'cu.project_id',
    dateCol: 'cu.created_at',
  });
  const rFilter = buildFilterConditions(filters, {
    projectCol: 'ar.project_id',
    dateCol: 'ar.created_at',
  });
  const mFilter = buildFilterConditions(filters, {
    projectCol: 'mp.project_id',
    dateCol: 'mp.created_at',
  });
  const cFilter = buildFilterConditions(filters, {
    projectCol: 'cc.project_id',
    dateCol: 'cc.updated_at',
  });

  const [projectsRes, uploadsRes, runsRes, mlRes, copilotRes] = await Promise.all([
    query(
      `
        SELECT
          p.id AS entity_id,
          p.id AS project_id,
          p.name AS project_name,
          p.status,
          p.primary_language,
          p.created_at,
          p.updated_at
        FROM projects p
        ${pFilter.whereSql}
        ORDER BY p.updated_at DESC
        LIMIT ${safeLimit}
      `,
      pFilter.params
    ),
    query(
      `
        SELECT
          cu.id AS entity_id,
          cu.project_id,
          p.name AS project_name,
          cu.original_filename,
          cu.supported_files,
          cu.created_at
        FROM code_uploads cu
        INNER JOIN projects p ON p.id = cu.project_id
        ${uFilter.whereSql}
        ORDER BY cu.created_at DESC
        LIMIT ${safeLimit}
      `,
      uFilter.params
    ),
    query(
      `
        SELECT
          ar.id AS entity_id,
          ar.project_id,
          p.name AS project_name,
          ar.status,
          ar.total_findings,
          ar.error_findings,
          ar.created_at
        FROM analysis_runs ar
        INNER JOIN projects p ON p.id = ar.project_id
        ${rFilter.whereSql}
        ORDER BY ar.created_at DESC
        LIMIT ${safeLimit}
      `,
      rFilter.params
    ),
    query(
      `
        SELECT
          mp.id AS entity_id,
          mp.project_id,
          COALESCE(p.name, 'Standalone Snippet') AS project_name,
          mp.predicted_label,
          mp.insecure_probability,
          mp.created_at
        FROM ml_predictions mp
        LEFT JOIN projects p ON p.id = mp.project_id
        ${mFilter.whereSql}
        ORDER BY mp.created_at DESC
        LIMIT ${safeLimit}
      `,
      mFilter.params
    ),
    query(
      `
        SELECT
          cc.id AS entity_id,
          cc.project_id,
          COALESCE(p.name, 'General AI Workspace') AS project_name,
          COUNT(cm.id)::int AS message_count,
          (ARRAY_AGG(cm.mode ORDER BY cm.created_at DESC, cm.id DESC)
            FILTER (WHERE cm.mode IS NOT NULL))[1] AS latest_mode,
          COALESCE(MAX(cm.created_at), cc.updated_at) AS event_at
        FROM copilot_conversations cc
        LEFT JOIN projects p ON p.id = cc.project_id
        LEFT JOIN copilot_messages cm ON cm.conversation_id = cc.id
        ${cFilter.whereSql}
        GROUP BY cc.id, p.name
        ORDER BY event_at DESC
        LIMIT ${safeLimit}
      `,
      cFilter.params
    ),
  ]);

  const events = [
    ...projectsRes.rows.map((r) => ({
      id: `project-${r.entity_id}`,
      module: 'projects',
      action:
        Math.abs(new Date(r.updated_at).getTime() - new Date(r.created_at).getTime()) < 2000
          ? 'Project Created'
          : 'Project Updated',
      projectId: r.project_id,
      projectName: r.project_name,
      detail: `Status: ${r.status.replace('_', ' ')} (${r.primary_language})`,
      timestamp: r.updated_at,
    })),
    ...uploadsRes.rows.map((r) => ({
      id: `upload-${r.entity_id}`,
      module: 'code_intelligence',
      action: 'Codebase Uploaded',
      projectId: r.project_id,
      projectName: r.project_name,
      detail: `${r.original_filename} (${r.supported_files} supported files)`,
      timestamp: r.created_at,
    })),
    ...runsRes.rows.map((r) => ({
      id: `scan-${r.entity_id}`,
      module: 'code_intelligence',
      action:
        r.status === 'completed'
          ? 'Semgrep Scan Completed'
          : r.status === 'failed'
            ? 'Semgrep Scan Failed'
            : `Semgrep Scan ${r.status}`,
      projectId: r.project_id,
      projectName: r.project_name,
      detail:
        r.status === 'completed'
          ? `${r.total_findings} findings (${r.error_findings} ERROR)`
          : `Run #${r.entity_id} status: ${r.status}`,
      timestamp: r.created_at,
    })),
    ...mlRes.rows.map((r) => ({
      id: `ml-${r.entity_id}`,
      module: 'ml',
      action: 'ML Risk Prediction',
      projectId: r.project_id,
      projectName: r.project_name,
      detail: `${r.predicted_label === 'potentially_insecure' ? 'Potentially Insecure' : 'Predicted Secure'} (${Math.round(Number(r.insecure_probability || 0) * 100)}% risk probability)`,
      timestamp: r.created_at,
    })),
    ...copilotRes.rows.map((r) => ({
      id: `copilot-${r.entity_id}`,
      module: 'copilot',
      action: 'AI Copilot Session',
      projectId: r.project_id,
      projectName: r.project_name,
      detail: `${r.message_count} messages${r.latest_mode ? ` • ${COPILOT_MODE_LABELS[r.latest_mode] || r.latest_mode}` : ''}`,
      timestamp: r.event_at,
    })),
  ];

  return events
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, safeLimit);
}

export async function getAnalyticsOverview(filters) {
  const { appliedFilters, availableProjects } = await resolveFilterContext(filters);

  const [
    projects,
    codeIntelligence,
    ml,
    copilot,
    projectBreakdown,
    recentTimeline,
  ] = await Promise.all([
    getProjectAnalytics(appliedFilters),
    getCodeIntelligenceAnalytics(appliedFilters),
    getMlAnalytics(appliedFilters),
    getCopilotAnalytics(appliedFilters),
    getProjectBreakdown(appliedFilters),
    getRecentActivityTimeline(appliedFilters, 15),
  ]);

  return {
    filters: appliedFilters,
    availableProjects,
    projects,
    codeIntelligence,
    ml,
    copilot,
    projectBreakdown,
    recentTimeline,
  };
}
