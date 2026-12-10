const CONFIGURED_API_ORIGIN = String(
  import.meta.env.VITE_API_BASE_URL || ''
)
  .trim()
  .replace(/\/+$/, '');

const API_BASE = CONFIGURED_API_ORIGIN
  ? CONFIGURED_API_ORIGIN.endsWith('/api')
    ? CONFIGURED_API_ORIGIN
    : `${CONFIGURED_API_ORIGIN}/api`
  : '/api';

export class ApiError extends Error {
  constructor(message, status = 500, errors = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.errors = errors;
  }
}

async function request(endpoint, options = {}) {
  const { headers: customHeaders, body, ...rest } = options;

  const config = {
    ...rest,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...customHeaders,
    },
    ...(body !== undefined
      ? { body: typeof body === 'string' ? body : JSON.stringify(body) }
      : {}),
  };

  const response = await fetch(`${API_BASE}${endpoint}`, config);

  let payload = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    payload = await response.json();
  }

  if (!response.ok) {
    throw new ApiError(
      payload?.message || `Request failed with status ${response.status}.`,
      response.status,
      payload?.errors || null
    );
  }

  return payload;
}

export async function fetchHealth(signal) {
  return request('/health', { method: 'GET', signal });
}

export async function fetchProjects(filters = {}, signal) {
  const params = new URLSearchParams();

  if (filters.status && filters.status !== 'all') {
    params.set('status', filters.status);
  }
  if (filters.search && filters.search.trim()) {
    params.set('search', filters.search.trim());
  }
  if (filters.sortBy) {
    params.set('sortBy', filters.sortBy);
  }
  if (filters.sortOrder) {
    params.set('sortOrder', filters.sortOrder);
  }

  const queryString = params.toString();
  return request(`/projects${queryString ? `?${queryString}` : ''}`, {
    method: 'GET',
    signal,
  });
}

export async function fetchProjectById(id, signal) {
  return request(`/projects/${encodeURIComponent(id)}`, {
    method: 'GET',
    signal,
  });
}

export async function createProject(projectData) {
  return request('/projects', {
    method: 'POST',
    body: projectData,
  });
}

export async function updateProject(id, projectData) {
  return request(`/projects/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: projectData,
  });
}

export async function deleteProject(id) {
  return request(`/projects/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function uploadProjectCodebase(projectId, file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE}/projects/${encodeURIComponent(projectId)}/code-uploads`);

    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable && typeof onProgress === 'function') {
        const percent = Math.min(
          100,
          Math.round((event.loaded / event.total) * 100)
        );
        onProgress(percent);
      }
    });

    xhr.addEventListener('load', () => {
      let payload = null;
      try {
        payload = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        payload = null;
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(payload);
        return;
      }

      reject(
        new ApiError(
          payload?.message || `Upload failed with status ${xhr.status}.`,
          xhr.status,
          payload?.errors || null
        )
      );
    });

    xhr.addEventListener('error', () => {
      reject(new ApiError('Network error occurred during ZIP upload.', 0));
    });

    xhr.addEventListener('abort', () => {
      reject(new ApiError('Upload was cancelled.', 0));
    });

    const formData = new FormData();
    formData.append('archive', file);
    xhr.send(formData);
  });
}

export async function fetchProjectUploads(projectId, signal) {
  return request(`/projects/${encodeURIComponent(projectId)}/code-uploads`, {
    method: 'GET',
    signal,
  });
}

export async function fetchCodeUploadById(uploadId, signal) {
  return request(`/code-uploads/${encodeURIComponent(uploadId)}`, {
    method: 'GET',
    signal,
  });
}

export async function startCodeAnalysis(uploadId) {
  return request(`/code-uploads/${encodeURIComponent(uploadId)}/analyze`, {
    method: 'POST',
  });
}

export async function fetchAnalysisRun(runId, signal) {
  return request(`/analysis-runs/${encodeURIComponent(runId)}`, {
    method: 'GET',
    signal,
  });
}

export async function fetchAnalysisFindings(runId, filters = {}, signal) {
  const params = new URLSearchParams();
  if (filters.severity && filters.severity !== 'ALL') {
    params.set('severity', filters.severity);
  }
  if (filters.search && filters.search.trim()) {
    params.set('search', filters.search.trim());
  }
  if (filters.sortBy) {
    params.set('sortBy', filters.sortBy);
  }
  if (filters.sortOrder) {
    params.set('sortOrder', filters.sortOrder);
  }

  const queryString = params.toString();
  return request(
    `/analysis-runs/${encodeURIComponent(runId)}/findings${
      queryString ? `?${queryString}` : ''
    }`,
    {
      method: 'GET',
      signal,
    }
  );
}

export async function fetchProjectAnalysisRuns(projectId, signal) {
  return request(`/projects/${encodeURIComponent(projectId)}/analysis-runs`, {
    method: 'GET',
    signal,
  });
}

export async function fetchMlHealth(signal) {
  return request('/ml/health', { method: 'GET', signal });
}

export async function fetchMlModelInfo(signal) {
  return request('/ml/model-info', { method: 'GET', signal });
}

export async function predictCFunctionRisk(payload) {
  return request('/ml/predict', {
    method: 'POST',
    body: payload,
  });
}

export async function fetchProjectMlPredictions(projectId, signal) {
  return request(`/projects/${encodeURIComponent(projectId)}/ml-predictions`, {
    method: 'GET',
    signal,
  });
}

export async function fetchCopilotHealth(signal) {
  return request('/copilot/health', { method: 'GET', signal });
}

export async function fetchGeneralConversations(signal) {
  return request('/copilot/conversations', { method: 'GET', signal });
}

export async function createGeneralConversation(title = 'New Conversation') {
  return request('/copilot/conversations', {
    method: 'POST',
    body: { title },
  });
}

export async function fetchProjectConversations(projectId, signal) {
  return request(
    `/projects/${encodeURIComponent(projectId)}/copilot/conversations`,
    { method: 'GET', signal }
  );
}

export async function createProjectConversation(projectId, title = 'New Conversation') {
  return request(
    `/projects/${encodeURIComponent(projectId)}/copilot/conversations`,
    {
      method: 'POST',
      body: { title },
    }
  );
}

export async function fetchConversationMessages(conversationId, signal) {
  return request(
    `/copilot/conversations/${encodeURIComponent(conversationId)}/messages`,
    { method: 'GET', signal }
  );
}

export async function sendCopilotMessage(conversationId, payload) {
  return request(
    `/copilot/conversations/${encodeURIComponent(conversationId)}/messages`,
    {
      method: 'POST',
      body: payload,
    }
  );
}

export async function deleteCopilotConversation(conversationId) {
  return request(
    `/copilot/conversations/${encodeURIComponent(conversationId)}`,
    {
      method: 'DELETE',
    }
  );
}

export async function fetchAnalyticsOverview(filters = {}, signal) {
  const params = new URLSearchParams();

  if (filters.range) {
    params.set('range', filters.range);
  }
  if (filters.startDate) {
    params.set('startDate', filters.startDate);
  }
  if (filters.endDate) {
    params.set('endDate', filters.endDate);
  }
  if (filters.projectId && filters.projectId !== 'all') {
    params.set('projectId', String(filters.projectId));
  }
  if (filters.bucket) {
    params.set('bucket', filters.bucket);
  }

  const queryString = params.toString();
  return request(`/analytics/overview${queryString ? `?${queryString}` : ''}`, {
    method: 'GET',
    signal,
  });
}
