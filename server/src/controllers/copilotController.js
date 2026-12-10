import { getAiProviderStatus } from '../services/aiProviderService.js';
import {
  createConversation,
  deleteConversation,
  getConversationById,
  getConversationMessages,
  listGeneralConversations,
  listProjectConversations,
  sendCopilotMessage,
} from '../services/copilotService.js';
import { parsePositiveIntId } from '../validators/codeIntelligenceValidator.js';
import {
  validateCreateConversation,
  validateSendMessage,
} from '../validators/copilotValidator.js';

export async function getCopilotHealth(req, res) {
  const status = getAiProviderStatus();

  res.status(200).json({
    status: 'ok',
    service: 'ForgeFlow AI Copilot',
    ...status,
  });
}

export async function getGeneralConversations(req, res) {
  const conversations = await listGeneralConversations();

  res.status(200).json({
    status: 'ok',
    count: conversations.length,
    data: conversations,
  });
}

export async function createGeneralConversation(req, res) {
  const { title } = validateCreateConversation(req.body);
  const conversation = await createConversation({ projectId: null, title });

  res.status(201).json({
    status: 'ok',
    data: conversation,
  });
}

export async function createProjectConversation(req, res) {
  const projectId = parsePositiveIntId(req.params.projectId, 'project ID');
  const { title } = validateCreateConversation(req.body);

  const conversation = await createConversation({ projectId, title });

  res.status(201).json({
    status: 'ok',
    data: conversation,
  });
}

export async function getProjectConversations(req, res) {
  const projectId = parsePositiveIntId(req.params.projectId, 'project ID');
  const conversations = await listProjectConversations(projectId);

  res.status(200).json({
    status: 'ok',
    count: conversations.length,
    data: conversations,
  });
}

export async function getConversationDetails(req, res) {
  const conversationId = parsePositiveIntId(
    req.params.conversationId,
    'conversation ID'
  );
  const conversation = await getConversationById(conversationId);

  res.status(200).json({
    status: 'ok',
    data: conversation,
  });
}

export async function listConversationMessages(req, res) {
  const conversationId = parsePositiveIntId(
    req.params.conversationId,
    'conversation ID'
  );
  const messages = await getConversationMessages(conversationId);

  res.status(200).json({
    status: 'ok',
    count: messages.length,
    data: messages,
  });
}

export async function postConversationMessage(req, res) {
  const conversationId = parsePositiveIntId(
    req.params.conversationId,
    'conversation ID'
  );
  const payload = validateSendMessage(req.body);

  const result = await sendCopilotMessage({
    conversationId,
    ...payload,
  });

  res.status(201).json({
    status: 'ok',
    data: result,
  });
}

export async function removeConversation(req, res) {
  const conversationId = parsePositiveIntId(
    req.params.conversationId,
    'conversation ID'
  );
  const deleted = await deleteConversation(conversationId);

  res.status(200).json({
    status: 'ok',
    message: 'Conversation deleted successfully.',
    data: deleted,
  });
}
