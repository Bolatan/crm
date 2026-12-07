import Conversation from '../models/Conversation.js';
import Lead from '../models/Lead.js';
import { findDuplicate } from './duplicates.js';
import { normalisePhone } from './normalize.js';

/**
 * Extracts inbound messaging events from Meta Messenger, Instagram DM,
 * and WhatsApp Business Cloud API webhook payloads (FR-SC-10).
 */
export function extractMessagingEvents(body) {
  const events = [];
  if (!body || typeof body !== 'object') return events;

  // WhatsApp Cloud API format
  if (body.object === 'whatsapp_business_account') {
    for (const entry of body.entry ?? []) {
      for (const change of entry.changes ?? []) {
        if (change.field !== 'messages') continue;
        const value = change.value ?? {};
        const contacts = new Map((value.contacts ?? []).map((c) => [String(c.wa_id), c]));
        const phoneNumberId = value.metadata?.phone_number_id ? String(value.metadata.phone_number_id) : null;

        for (const msg of value.messages ?? []) {
          const senderId = String(msg.from ?? '');
          if (!senderId || !msg.id) continue;
          const contact = contacts.get(senderId);
          const text =
            msg.text?.body ??
            msg.button?.text ??
            msg.interactive?.button_reply?.title ??
            msg.interactive?.list_reply?.title ??
            `[${msg.type || 'message'}]`;

          events.push({
            provider: 'meta',
            channel: 'whatsapp',
            leadSource: 'whatsapp',
            externalThreadId: `wa:${phoneNumberId || 'default'}:${senderId}`,
            externalSenderId: senderId,
            externalMessageId: String(msg.id),
            senderName: contact?.profile?.name || `WhatsApp ${senderId}`,
            senderPhone: senderId.startsWith('+') ? senderId : `+${senderId}`,
            senderHandle: null,
            pageId: phoneNumberId,
            text,
            timestamp: msg.timestamp ? new Date(Number(msg.timestamp) * 1000) : new Date(),
            referral: msg.referral ?? null,
            raw: msg,
          });
        }
      }
    }
    return events;
  }

  // Messenger & Instagram DM format
  const channel = body.object === 'instagram' ? 'instagram_dm' : 'messenger';
  const leadSource = body.object === 'instagram' ? 'instagram' : 'facebook';

  for (const entry of body.entry ?? []) {
    const pageId = entry.id ? String(entry.id) : null;
    for (const item of entry.messaging ?? []) {
      if (item.message?.is_echo) continue;
      const senderId = item.sender?.id ? String(item.sender.id) : null;
      const text = item.message?.text ?? item.postback?.title ?? null;
      const referral = item.referral ?? item.postback?.referral ?? item.message?.referral ?? null;
      if (!senderId || (!text && !referral)) continue;

      const msgId = item.message?.mid || `${senderId}:${item.timestamp || Date.now()}`;
      events.push({
        provider: 'meta',
        channel,
        leadSource,
        externalThreadId: `${channel}:${pageId || 'default'}:${senderId}`,
        externalSenderId: senderId,
        externalMessageId: String(msgId),
        senderName:
          item.sender?.name ||
          (channel === 'instagram_dm' ? `Instagram DM ${senderId}` : `Messenger ${senderId}`),
        senderPhone: null,
        senderHandle: item.sender?.username ?? null,
        pageId,
        text: text || `[Click-to-message ad referral]`,
        timestamp: item.timestamp ? new Date(Number(item.timestamp)) : new Date(),
        referral,
        raw: item,
      });
    }
  }

  return events;
}

export async function processInboundConversationEvent(evt) {
  const filter = { channel: evt.channel, externalThreadId: evt.externalThreadId };
  let conversation = await Conversation.findOne(filter);

  if (!conversation) {
    try {
      conversation = await Conversation.create({
        ...filter,
        provider: evt.provider,
        externalSenderId: evt.externalSenderId,
        senderName: evt.senderName,
        senderPhone: evt.senderPhone,
        senderHandle: evt.senderHandle,
        pageId: evt.pageId,
        adId: evt.referral?.ad_id ?? evt.referral?.source_id ?? null,
        referral: evt.referral,
        messages: [
          {
            externalMessageId: evt.externalMessageId,
            direction: 'inbound',
            text: evt.text,
            timestamp: evt.timestamp,
            raw: evt.raw,
          },
        ],
        lastMessageAt: evt.timestamp,
      });
    } catch (err) {
      if (err?.code !== 11000) throw err;
      conversation = await Conversation.findOne(filter);
    }
  } else {
    const alreadyHasMsg = conversation.messages.some(
      (m) => m.externalMessageId === evt.externalMessageId,
    );
    if (!alreadyHasMsg) {
      conversation.messages.push({
        externalMessageId: evt.externalMessageId,
        direction: 'inbound',
        text: evt.text,
        timestamp: evt.timestamp,
        raw: evt.raw,
      });
      conversation.lastMessageAt = evt.timestamp;
      if (evt.referral && !conversation.adId) {
        conversation.adId = evt.referral?.ad_id ?? evt.referral?.source_id ?? null;
        conversation.referral = evt.referral;
      }
      await conversation.save();
    }
  }

  // Link to existing lead or create a new lead idempotently
  let lead = conversation.leadId ? await Lead.findById(conversation.leadId) : null;
  const platformLeadId = `conv:${evt.externalThreadId}`;

  if (!lead) {
    lead = await Lead.findOne({ platform: evt.leadSource, platform_lead_id: platformLeadId });
  }

  if (!lead) {
    const normalised_phone = normalisePhone(evt.senderPhone);
    const duplicate = normalised_phone ? await findDuplicate({ phone: normalised_phone }) : null;
    try {
      lead = await Lead.create({
        name: evt.senderName || `${evt.channel} prospect`,
        phone: evt.senderPhone,
        message: evt.text,
        source: evt.leadSource,
        platform: evt.leadSource,
        platform_lead_id: platformLeadId,
        page_id: evt.pageId,
        ad_id: evt.referral?.ad_id ?? evt.referral?.source_id ?? null,
        campaign: evt.referral?.headline ?? null,
        fbclid: evt.referral?.ctwa_clid ?? null,
        click_id: evt.referral?.ctwa_clid ?? null,
        submission_time: evt.timestamp,
        normalised_phone,
        is_duplicate: Boolean(duplicate),
        duplicate_of: duplicate?._id ?? null,
        primary_conversation_id: conversation._id,
        conversation_ids: [conversation._id],
        source_meta: {
          provider: evt.provider,
          channel: evt.channel,
          externalThreadId: evt.externalThreadId,
          referral: evt.referral,
        },
        raw_payload: evt.raw,
      });
    } catch (err) {
      if (err?.code === 11000) {
        lead = await Lead.findOne({ platform: evt.leadSource, platform_lead_id: platformLeadId });
      } else {
        throw err;
      }
    }
  }

  if (lead) {
    let changed = false;
    if (!lead.primary_conversation_id) {
      lead.primary_conversation_id = conversation._id;
      changed = true;
    }
    if (!lead.conversation_ids?.some((id) => String(id) === String(conversation._id))) {
      lead.conversation_ids = [...(lead.conversation_ids ?? []), conversation._id];
      changed = true;
    }
    if (changed) await lead.save();

    if (String(conversation.leadId ?? '') !== String(lead._id)) {
      conversation.leadId = lead._id;
      await conversation.save();
    }
  }

  return { conversation, lead };
}
