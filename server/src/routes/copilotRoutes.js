import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler.js';
import {
  createGeneralConversation,
  getConversationDetails,
  getCopilotHealth,
  getGeneralConversations,
  listConversationMessages,
  postConversationMessage,
  removeConversation,
} from '../controllers/copilotController.js';

const router = Router();

router.get('/health', asyncHandler(getCopilotHealth));
router.get('/conversations', asyncHandler(getGeneralConversations));
router.post('/conversations', asyncHandler(createGeneralConversation));
router.get('/conversations/:conversationId', asyncHandler(getConversationDetails));
router.delete('/conversations/:conversationId', asyncHandler(removeConversation));
router.get(
  '/conversations/:conversationId/messages',
  asyncHandler(listConversationMessages)
);
router.post(
  '/conversations/:conversationId/messages',
  asyncHandler(postConversationMessage)
);

export default router;
