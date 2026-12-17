import { Router } from 'express';
import { z } from 'zod';
import { connectDB } from '../db.js';
import Connector from '../models/Connector.js';
import MarketingPost from '../models/MarketingPost.js';
import Lead from '../models/Lead.js';
import { decryptSecret } from '../services/crypto.js';
import { requireRole } from '../middleware/session.js';
import { facebookPageChoices,resolveFacebookPage,publishFacebookPost } from '../services/facebookPublishing.js';
import { sendLinkedInConversion } from '../services/linkedinConversions.js';

const router = Router();
router.use(async (_req, _res, next) => { try { await connectDB(); next(); } catch (e) { next(e); } });
const providers = ['facebook', 'instagram', 'linkedin', 'tiktok', 'whatsapp'];
const metaConnectors=()=>Connector.find({provider:'meta',status:{$in:['connected','expiring']}}).sort({updatedAt:-1,_id:-1}).select('provider status name accountName pages').lean();
async function facebookDestination(targets){
 const page=resolveFacebookPage(await metaConnectors(),targets?.facebook);
 let token;try{token=decryptSecret(page.pageAccessToken);}catch{throw new Error('Facebook Page token could not be decrypted. Reconnect Meta in Connectors.');}
 if(!token)throw new Error('Selected Facebook Page has no usable Page access token.');
 return {page,token};
}
const inputSchema = z.object({
  content: z.string().trim().min(1).max(3000),
  mediaUrl: z.string().url().optional().nullable(),
  mediaType: z.enum(['none', 'image', 'video']).default('none'),
  platforms: z.array(z.enum(providers)).min(1),
  targets: z.record(z.string(), z.string()).optional().default({}),
  scheduledAt: z.string().datetime().optional().nullable(),
  whatsapp: z.object({ recipients: z.array(z.string().regex(/^\+[1-9]\d{7,14}$/)).optional(), templateName: z.string().optional(), language: z.string().optional() }).optional(),
});
router.get('/status', async (_req, res) => {
  const connectors = await Connector.find({ provider: { $in: [...providers, 'meta'] }, status: { $in: ['connected', 'expiring'] } }).select('provider name accountName status config pages').sort({updatedAt:-1,_id:-1}).lean();
  const byProvider = {};
  for (const provider of providers) byProvider[provider] = connectors.filter(c => provider === 'facebook' || provider === 'instagram' || provider === 'whatsapp' ? c.provider === 'meta' : c.provider === provider).map(c => ({ id: String(c._id), name: c.accountName || c.name, status: c.status, targets: (c.pages || []).map(p => ({ id: p.pageId, name: p.pageName, instagramAccountId: p.instagramAccountId })) }));
  byProvider.tiktok = process.env.TIKTOK_CONTENT_ACCESS_TOKEN ? [{ id: 'environment', name: 'TikTok Content Posting API', status: 'connected', targets: [] }] : [];
  const linkedin = connectors.find(c => c.provider === 'linkedin');
  res.json({ providers: byProvider, facebookPages: facebookPageChoices(connectors), linkedinCapi: { configured: Boolean(linkedin?.config?.marketing?.conversionRules && Object.values(linkedin.config.marketing.conversionRules).some(Boolean)), conversionRules: linkedin?.config?.marketing?.conversionRules || {}, authorUrn: linkedin?.config?.marketing?.authorUrn || '' } });
});
router.put('/linkedin-capi', requireRole('admin', 'manager'), async (req, res) => {
  const p = z.object({ lead: z.string().trim().optional(), qualified: z.string().trim().optional(), converted: z.string().trim().optional(), authorUrn: z.string().trim().optional() }).safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: 'Invalid conversion rule identifiers' });
  const connector = await Connector.findOne({ provider: 'linkedin', status: { $in: ['connected', 'expiring'] } }).sort({ updatedAt: -1 });
  if (!connector) return res.status(404).json({ error: 'Connect LinkedIn in Connectors first' });
  connector.config = connector.config || {};
  connector.config.marketing = connector.config.marketing || {};
  connector.config.marketing.conversionRules = Object.fromEntries(Object.entries(p.data).filter(([k,v]) => k !== 'authorUrn' && v));
  if (p.data.authorUrn !== undefined) connector.config.marketing.authorUrn = p.data.authorUrn;
  await connector.save();
  res.json({ ok: true, conversionRules: connector.config.marketing.conversionRules });
});
router.post('/linkedin-capi/test', requireRole('admin', 'manager'), async (req, res) => {
  const { leadId } = req.body || {};
  if (!leadId) return res.status(400).json({ error: 'leadId is required' });
  const Lead = (await import('../models/Lead.js')).default;
  const lead = await Lead.findById(leadId);
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  try { res.json(await sendLinkedInConversion(lead, 'lead')); }
  catch (e) { res.status(502).json({ error: e.message }); }
});
router.get('/posts', async (_req, res) => {
  const posts = await MarketingPost.find().sort({ scheduledAt: -1, createdAt: -1 }).limit(100);
  res.json({ posts });
});
router.post('/posts', async (req, res) => {
  const p = inputSchema.safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: 'Invalid post', details: p.error.issues });
  const d = p.data;
  if(d.platforms.includes('facebook')){try{await facebookDestination(d.targets);}catch(e){return res.status(422).json({error:e.message});}}
  if (d.platforms.some(x => ['instagram','tiktok'].includes(x)) && !d.mediaUrl) return res.status(422).json({ error: 'Instagram and TikTok posts require a public media URL.' });
  if (d.platforms.includes('tiktok') && d.mediaType !== 'video') return res.status(422).json({ error: 'TikTok Direct Post requires video media.' });
  if (d.platforms.includes('tiktok') && d.content.length > 2200) return res.status(422).json({ error: 'TikTok captions must be 2,200 characters or fewer.' });
  if (d.platforms.includes('whatsapp') && (!d.whatsapp?.templateName || !d.whatsapp?.recipients?.length)) return res.status(422).json({ error: 'WhatsApp requires an approved template and at least one opted-in recipient.' });
  if (d.platforms.includes('whatsapp')) {
    const consented = await Lead.find({ consent_whatsapp: true, $or: [{ normalised_phone: { $in: d.whatsapp.recipients } }, { phone: { $in: d.whatsapp.recipients } }] }).select('phone normalised_phone').lean();
    const approvedNumbers = new Set(consented.flatMap(lead => [lead.normalised_phone, lead.phone].filter(Boolean).map(value => String(value).replace(/\D/g, ''))));
    const unconsented = d.whatsapp.recipients.filter(number => !approvedNumbers.has(number.replace(/\D/g, '')));
    if (unconsented.length) return res.status(422).json({ error: 'WhatsApp recipients must be CRM leads with recorded WhatsApp consent.', unconsented });
  }
  const scheduledAt = d.scheduledAt ? new Date(d.scheduledAt) : null;
  const post = await MarketingPost.create({ ...d, scheduledAt, status: scheduledAt && scheduledAt > new Date() ? 'scheduled' : 'draft', createdBy: req.user.id, updatedBy: req.user.id });
  res.status(201).json({ post });
});
router.patch('/posts/:id', async (req, res) => {
  const post = await MarketingPost.findById(req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found' });
  if (!['draft','scheduled','failed'].includes(post.status)) return res.status(409).json({ error: 'Only draft, scheduled or failed posts can be edited.' });
  const p = inputSchema.partial().safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: 'Invalid post update', details: p.error.issues });
  const updates={...p.data};
  if(p.data.targets)updates.targets={...(post.targets||{}),...p.data.targets};
  if((p.data.platforms||post.platforms).includes('facebook')){
    try{await facebookDestination(updates.targets||post.targets);}catch(e){return res.status(422).json({error:e.message});}
  }
  if(p.data.scheduledAt!==undefined){updates.scheduledAt=p.data.scheduledAt?new Date(p.data.scheduledAt):null;updates.status=updates.scheduledAt&&updates.scheduledAt>new Date()?'scheduled':'draft';}
  // A scheduled/automatic/manual publish may have claimed the post while validation ran.
  const updated=await MarketingPost.findOneAndUpdate({_id:post._id,status:post.status,updatedAt:post.updatedAt},{$set:{...updates,updatedBy:req.user.id}},{new:true,runValidators:true});
  if(!updated)return res.status(409).json({error:'Post changed or publishing started. Refresh the queue.'});
  res.json({post:updated});
});
router.delete('/posts/:id', async (req, res) => {
  const post = await MarketingPost.findById(req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found' });
  if (post.status === 'publishing') return res.status(409).json({ error: 'Post is currently publishing.' });
  post.status = 'cancelled'; await post.save(); res.json({ ok: true });
});

export async function publishToPlatform(post, platform, facebook, boundConnector) {
  if(platform==='facebook'){
    const {page,token}=facebook||await facebookDestination(post.targets);
    return publishFacebookPost(post,page,token,process.env.META_GRAPH_API_VERSION||'v27.0');
  }
  const connector = boundConnector || await Connector.findOne({ provider: ['facebook','instagram','whatsapp'].includes(platform) ? 'meta' : platform, status: { $in: ['connected','expiring'] } }).sort({ updatedAt: -1 });
  if (!connector && !(platform === 'tiktok' && process.env.TIKTOK_CONTENT_ACCESS_TOKEN)) throw new Error(`${platform} is not connected in Connectors.`);
  const token = platform === 'tiktok'
    ? (process.env.TIKTOK_CONTENT_ACCESS_TOKEN || decryptSecret(connector?.config?.contentAccessToken))
    : platform === 'whatsapp'
      ? (process.env.WHATSAPP_ACCESS_TOKEN || decryptSecret(connector?.accessToken))
      : decryptSecret(connector?.accessToken);
  const graphVersion = process.env.META_GRAPH_API_VERSION || 'v27.0';
  if (platform === 'instagram') {
    const pageId = post.targets?.instagram || connector.pages?.find(p => p.instagramAccountId)?.instagramAccountId;
    const page = connector.pages?.find(p => p.instagramAccountId === pageId);
    const pageToken = decryptSecret(page?.pageAccessToken) || token;
    if (!pageId || !pageToken || !post.mediaUrl) throw new Error('Select a connected Instagram professional account and provide public media URL.');
    const type = post.mediaType === 'video' ? 'video_url' : 'image_url';
    const create = await fetch(`https://graph.facebook.com/${graphVersion}/${pageId}/media`, { method:'POST', body:new URLSearchParams({ [type]:post.mediaUrl, ...(post.mediaType === 'video' ? { media_type:'REELS' } : {}), caption:post.content, access_token:pageToken }) });
    const c=await create.json(); if(!create.ok) throw new Error(c.error?.message || 'Instagram media container failed');
    const publish=await fetch(`https://graph.facebook.com/${graphVersion}/${pageId}/media_publish`,{method:'POST',body:new URLSearchParams({creation_id:c.id,access_token:pageToken})});
    const j=await publish.json(); if(!publish.ok) throw new Error(j.error?.message || 'Instagram publish failed'); return { id:j.id };
  }
  if (platform === 'linkedin') {
    const author = post.targets?.linkedin || connector.config?.marketing?.authorUrn || process.env.LINKEDIN_AUTHOR_URN;
    if (!author || !token) throw new Error('Set LINKEDIN_AUTHOR_URN (or configure the author URN in Marketing) and connect LinkedIn with posting permissions.');
    const r=await fetch('https://api.linkedin.com/rest/posts',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json','Linkedin-Version':process.env.LINKEDIN_API_VERSION||'202611','X-Restli-Protocol-Version':'2.0.0'},body:JSON.stringify({author,commentary:post.content,visibility:'PUBLIC',distribution:{feedDistribution:'MAIN_FEED',targetEntities:[]},lifecycleState:'PUBLISHED',isReshareDisabledByAuthor:false})});
    const j=await r.json().catch(()=>({})); if(!r.ok) throw new Error(j.message||`LinkedIn post failed (${r.status})`); return { id:r.headers.get('x-restli-id')||j.id };
  }
  if (platform === 'tiktok') {
    if (!token || post.mediaType !== 'video') throw new Error('TikTok Direct Post currently requires a connected account and video media URL.');
    const init=await fetch('https://open.tiktokapis.com/v2/post/publish/video/init/',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({post_info:{title:post.content,privacy_level:'PUBLIC_TO_EVERYONE',disable_duet:false,disable_comment:false,disable_stitch:false,video_cover_timestamp_ms:1000},source_info:{source:'PULL_FROM_URL',video_url:post.mediaUrl}})});
    const j=await init.json(); if(!init.ok||j.error?.code!=='ok') throw new Error(j.error?.message||'TikTok post initialization failed'); return { publishId:j.data?.publish_id, status:'processing' };
  }
  if (platform === 'whatsapp') {
    const phoneId=(boundConnector&&post.targets?.whatsapp) || connector.config?.phoneNumberId || process.env.WHATSAPP_PHONE_NUMBER_ID;
    if (!phoneId || !token) throw new Error('Configure WhatsApp Business phone number ID and access token in Connectors.');
    const recipients=post.whatsapp?.recipients||[];
    const results=[];
    for (const to of recipients) {
      const r=await fetch(`https://graph.facebook.com/${graphVersion}/${phoneId}/messages`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({messaging_product:'whatsapp',to:to.replace(/\D/g,''),type:'template',template:{name:post.whatsapp.templateName,language:{code:post.whatsapp.language||'en_US'}}})});
      const j=await r.json(); if(!r.ok) throw new Error(j.error?.message||'WhatsApp template send failed'); results.push(j.messages?.[0]?.id);
    }
    return { messageIds:results, recipients:recipients.length, note:'Sent as approved WhatsApp template messages; not a WhatsApp Status post.' };
  }
  throw new Error(`Publishing to ${platform} is not supported.`);
}

export async function publishMarketingPost(post) {
  const outcomes=[];let facebook,preflightError;
  // If a previously scheduled post lacks its explicit Page, do not publish any
  // channel until the destination can be reviewed. This keeps it editable.
  if(post.platforms.includes('facebook')){
    try{facebook=await facebookDestination(post.targets);}catch(e){preflightError=e.message;}
  }
  for (const platform of post.platforms) {
    if(preflightError){outcomes.push({platform,status:'failed',error:platform==='facebook'?preflightError:'Not attempted: select a valid Facebook Page first.'});continue;}
    try { outcomes.push({ platform, status:'published', ...(await publishToPlatform(post,platform,facebook)) }); }
    catch (e) { outcomes.push({ platform, status:'failed', error:e.message }); }
  }
  post.results=outcomes;
  const successes=outcomes.filter(x=>x.status==='published').length;
  post.status=successes===outcomes.length?'published':successes?'partial':'failed';
  post.publishedAt=successes?new Date():null;
  post.attempts=(post.attempts||0)+1;
  post.lastError=outcomes.filter(x=>x.status==='failed').map(x=>`${x.platform}: ${x.error}`).join('; ')||null;
  post.nextRetryAt=!preflightError&&post.status==='failed'&&post.attempts<4?new Date(Date.now()+Math.min(60,5*2**(post.attempts-1))*60_000):null;
  await post.save();
  return outcomes;
}
router.post('/posts/:id/publish', async (req,res) => {
  const post=await MarketingPost.findById(req.params.id);
  if(!post)return res.status(404).json({error:'Post not found'});
  if(!['draft','failed','scheduled'].includes(post.status))return res.status(409).json({error:'Post cannot be published in its current state.'});
  if(post.platforms.includes('facebook')){try{await facebookDestination(post.targets);}catch(e){return res.status(422).json({error:e.message});}}
  const locked=await MarketingPost.findOneAndUpdate({_id:post._id,status:post.status,updatedAt:post.updatedAt},{$set:{status:'publishing'}},{new:true});
  if(!locked)return res.status(409).json({error:'Post changed or publishing started. Refresh the queue.'});
  const results=await publishMarketingPost(locked);
  res.json({post:locked,results});
});
export default router;
