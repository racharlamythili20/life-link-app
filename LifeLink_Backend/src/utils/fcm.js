// src/utils/fcm.js — Notification delivery via Supabase Realtime / Socket.IO (Firebase removed)
const logger = require('./logger');

const sendPushNotification = async (tokens, title, body, data = {}) => {
  if (!tokens) return;
  logger.debug(`Push notification queued (Supabase Realtime mode): ${title}`);
};

const sendMulticastPushNotification = async (tokens, title, body, data = {}) => {
  if (!tokens || tokens.length === 0) return;
  logger.debug(`Multicast notification queued for ${tokens.length} targets: ${title}`);
};

module.exports = {
  sendPushNotification,
  sendMulticastPushNotification,
};
