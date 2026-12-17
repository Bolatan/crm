// The Page is an explicit, persisted destination. Never fall back to another Page
// or a user access token when its Page token is missing.
export const validFacebookPageId=id=>typeof id==='string'&&/^\d{1,64}$/.test(id);
const eligibleConnector=c=>c?.provider==='meta'&&['connected','expiring'].includes(c.status);
const eligiblePage=p=>validFacebookPageId(p?.pageId)&&p.enabled===true&&typeof p.pageAccessToken==='string'&&p.pageAccessToken.length>0;
function pages(connectors){
 const byId=new Map();
 for(const c of connectors.filter(eligibleConnector)){
  for(const page of c.pages||[]){
   if(!eligiblePage(page)||byId.has(page.pageId))continue;
   byId.set(page.pageId,{page,connector:c});
  }
 }
 return byId;
}
// Input connectors should be ordered newest first; duplicate Page IDs are deduped.
export function facebookPageChoices(connectors){
 return Array.from(pages(connectors).values(),({page,connector})=>({id:page.pageId,name:page.pageName||'Facebook Page '+page.pageId,accountName:connector.accountName||connector.name||''}))
  .sort((a,b)=>a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
}
export function resolveFacebookPage(connectors,id){
 if(!validFacebookPageId(id))throw new Error('Select a Facebook Page before saving or publishing.');
 const entry=pages(connectors).get(id);
 if(!entry)throw new Error('Selected Facebook Page is not enabled or has no Page access token. Reconnect Meta in Connectors and select the Page again.');
 return entry.page;
}
export async function publishFacebookPost(post,page,token,graphVersion,fetcher=fetch){
 const pageId=post.targets?.facebook;
 if(!validFacebookPageId(pageId)||page?.pageId!==pageId||!token)throw new Error('Selected Facebook Page or Page token is unavailable.');
 let endpoint='feed',body=new URLSearchParams({message:post.content,access_token:token});
 if(post.mediaUrl&&post.mediaType==='image'){endpoint='photos';body.set('url',post.mediaUrl);}
 else if(post.mediaUrl&&post.mediaType==='video'){endpoint='videos';body=new URLSearchParams({file_url:post.mediaUrl,description:post.content,access_token:token});}
 else if(post.mediaUrl)body.set('link',post.mediaUrl);
 const response=await fetcher(`https://graph.facebook.com/${graphVersion}/${pageId}/${endpoint}`,{method:'POST',body});
 const result=await response.json();
 if(!response.ok)throw new Error(result.error?.message||'Facebook publishing failed');
 return {id:result.id||result.post_id,pageId,pageName:page.pageName||'Facebook Page '+pageId};
}
