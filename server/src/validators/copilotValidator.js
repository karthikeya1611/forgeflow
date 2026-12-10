import { AppError } from '../middleware/errorHandler.js';
import { parsePositiveIntId } from './codeIntelligenceValidator.js';

export const COPILOT_MODES = [
  'general_chat',
  'explain_code',
  'project_qa',
  'explain_bug',
  'suggest_fix',
  'generate_tests',
  'generate_docs',
];

const MAX_MESSAGE_CHARS = 8000;
const MAX_SELECTED_CODE_CHARS = 20000;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function validateCreateConversation(body) {
  if (body === undefined || body === null) {
    return { title: 'New Conversation' };
  }
  if (!isPlainObject(body)) {
    throw new AppError('Request body must be a JSON object.', 400);
  }

  let title = 'New Conversation';
  if (body.title !== undefined && body.title !== null) {
    if (typeof body.title !== 'string') {
      throw new AppError('title must be a string.', 400);
    }
    const trimmed = body.title.trim();
    if (trimmed.length > 200) {
      throw new AppError('title must be 200 characters or fewer.', 400);
    }
    if (trimmed) {
      title = trimmed;
    }
  }

  return { title };
}

export function validateSendMessage(body) {
  if (!isPlainObject(body)) {
    throw new AppError('Request body must be a JSON object.', 400);
  }

  const errors = [];

  let mode = 'project_qa';
  if (body.mode !== undefined) {
    if (typeof body.mode !== 'string' || !COPILOT_MODES.includes(body.mode.trim())) {
      errors.push(`mode must be one of: ${COPILOT_MODES.join(', ')}.`);
    } else {
      mode = body.mode.trim();
    }
  }

  let message = '';
  if (typeof body.message !== 'string' || !body.message.trim()) {
    errors.push('message is required and cannot be empty.');
  } else if (body.message.length > MAX_MESSAGE_CHARS) {
    errors.push(
      `message must be ${MAX_MESSAGE_CHARS} characters or fewer.`
    );
  } else {
    message = body.message.trim();
  }

  let uploadId = null;
  if (
    body.upload_id !== undefined &&
    body.upload_id !== null &&
    body.upload_id !== ''
  ) {
    try {
      uploadId = parsePositiveIntId(body.upload_id, 'upload_id');
    } catch (err) {
      errors.push(err.message);
    }
  }

  let findingId = null;
  if (
    body.finding_id !== undefined &&
    body.finding_id !== null &&
    body.finding_id !== ''
  ) {
    try {
      findingId = parsePositiveIntId(body.finding_id, 'finding_id');
    } catch (err) {
      errors.push(err.message);
    }
  }

  let selectedCode = null;
  if (
    body.selected_code !== undefined &&
    body.selected_code !== null &&
    body.selected_code !== ''
  ) {
    if (typeof body.selected_code !== 'string') {
      errors.push('selected_code must be a string.');
    } else if (body.selected_code.length > MAX_SELECTED_CODE_CHARS) {
      errors.push(
        `selected_code must be ${MAX_SELECTED_CODE_CHARS} characters or fewer.`
      );
    } else if (body.selected_code.trim()) {
      selectedCode = body.selected_code.replace(/\r\n/g, '\n');
    }
  }

  if (errors.length > 0) {
    throw new AppError('Validation failed.', 400, errors);
  }

  return {
    mode,
    message,
    uploadId,
    findingId,
    selectedCode,
  };
}
