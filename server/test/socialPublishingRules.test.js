import {test} from 'node:test';
import assert from 'node:assert/strict';
import {destinations,sameDestination,publicationStatus,PUBLISH_ROLES,SOCIAL_PUBLISH_ROLES,SOCIAL_REVIEW_ROLES,marketingReviewAuthority,socialPublisherAuthority,permitsOwnMarketingReview} from '../src/oik/socialPublishingRules.js';

const connectors=[
 {_id:'meta1',provider:'meta',status:'connected',name:'Business',accessToken:'SECRET',pages:[
 {pageId:'123',pageName:'Property',enabled:true,pageAccessToken:'PAGE_SECRET',instagramAccountId:'55'},
 {pageId:'234',pageName:'Disabled',enabled:false,pageAccessToken:'SECRET'}],config:{phoneNumberId:'444'}},
 {_id:'li1',provider:'linkedin',status:'connected',name:'LinkedIn',accessToken:'SECRET',config:{marketing:{authorUrn:'urn:li:organization:42'}}},
 {_id:'bad',provider:'meta',status:'revoked',pages:[{pageId:'999',enabled:true,pageAccessToken:'SECRET'}]},
];
test('only eligible configured destinations and no raw secrets',()=>{
 const d=destinations(connectors,{TIKTOK_CONTENT_ACCESS_TOKEN:'MY_TOKEN'});
 assert.deepEqual(d.map(x=>x.platform).sort(),['facebook','instagram','linkedin','tiktok','whatsapp']);
 assert.equal(d.find(x=>x.platform==='facebook').target,'123');
 assert.equal(d.find(x=>x.platform==='instagram').target,'55');
 assert.equal(d.find(x=>x.platform==='whatsapp').target,'444');
 assert.equal(JSON.stringify(d).includes('SECRET'),false);
 assert.equal(JSON.stringify(d).includes('MY_TOKEN'),false);
});
test('destination or TikTok credential change invalidates prior approval',()=>{
 const old=destinations(connectors,{TIKTOK_CONTENT_ACCESS_TOKEN:'old'});
 const next=destinations(connectors,{TIKTOK_CONTENT_ACCESS_TOKEN:'new'});
 assert.equal(sameDestination(old[0],next[0]),true);
 assert.equal(sameDestination(old.find(x=>x.platform==='tiktok'),next.find(x=>x.platform==='tiktok')),false);
 assert.equal(sameDestination(old[0],{...old[0],target:'other'}),false);
 assert.equal(sameDestination(old[0],undefined),false);
});
test('accepted, processing, and uncertain results are distinct; departmental publishing roles remain separate',()=>{
 assert.equal(publicationStatus('facebook',{id:'p'}),'published');
 assert.equal(publicationStatus('facebook',{}),'delivery_uncertain');
 assert.equal(publicationStatus('tiktok',{publishId:'x'}),'processing');
 assert.equal(publicationStatus('whatsapp',{messageIds:['msg']}),'accepted');
 assert.equal(publicationStatus('whatsapp',{messageIds:[null]}),'delivery_uncertain');
 assert.equal(PUBLISH_ROLES.includes('compliance'),false);
 assert.equal(PUBLISH_ROLES.includes('admin'),false);
});

test('System Administrator override is available only for integrated social approval and publishing',()=>{
 const integrated={destination:{platform:'facebook',target:'123'}};
 assert.equal(marketingReviewAuthority('admin',integrated),'admin_override');
 assert.equal(marketingReviewAuthority('admin',undefined),null);
 assert.equal(marketingReviewAuthority('admin',null),null);
 assert.equal(marketingReviewAuthority('compliance',integrated),'compliance');
 assert.equal(marketingReviewAuthority('compliance',undefined),'compliance');
 for(const role of ['sales_head','telesales','field_sales','board','finance','buyer','agent','cx']){
  assert.equal(marketingReviewAuthority(role,integrated),null);
 }
 assert.deepEqual(SOCIAL_REVIEW_ROLES,['admin','compliance','social_media_manager']);
 assert.equal(SOCIAL_PUBLISH_ROLES.includes('admin'),true);
 assert.equal(socialPublisherAuthority('admin'),'admin_override');
 assert.equal(socialPublisherAuthority('sales_head'),'sales');
 assert.equal(SOCIAL_PUBLISH_ROLES.includes('compliance'),false);
 assert.equal(socialPublisherAuthority('compliance'),null);
});

test('Social Media Manager has integrated publishing and review authority but no generic marketing approval',()=>{
 assert.equal(marketingReviewAuthority('social_media_manager',{}),'social_media_manager');
 assert.equal(marketingReviewAuthority('social_media_manager',undefined),null);
 assert.equal(marketingReviewAuthority('social_media_manager',null),null);
 assert.ok(SOCIAL_REVIEW_ROLES.includes('social_media_manager'));
 assert.ok(SOCIAL_PUBLISH_ROLES.includes('social_media_manager'));
 assert.equal(socialPublisherAuthority('social_media_manager'),'social_media_manager');
 assert.ok(permitsOwnMarketingReview('social_media_manager'));
 assert.equal(permitsOwnMarketingReview('compliance'),false);
 assert.equal(PUBLISH_ROLES.includes('social_media_manager'),false);
});
