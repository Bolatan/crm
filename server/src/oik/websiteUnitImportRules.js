// Imported units follow the ordinary CRM unit creation workflow. Website status
// and pricing are suggestions, not evidence of ownership, availability or title.
const assetTypes={land:'plot',plot:'plot',house:'house',apartment:'flat',flat:'flat',commercial:'commercial'};
export const websiteAssetType = type => typeof type==='string' && Object.hasOwn(assetTypes,type.trim().toLowerCase()) ? assetTypes[type.trim().toLowerCase()] : undefined;
export function websiteImportBlockReason(listing){
 if(!listing?.snapshot||listing.removed)return 'Removed or missing listing cannot be imported';
 if(listing.importedUnitId)return 'This website listing has already been imported';
 if(listing.unitId)return 'This listing is already linked to a CRM unit; use the existing unit';
 if(listing.snapshot.listingStatus!=='available'||!['for-sale','rent','lease'].includes(listing.snapshot.status))return 'Only available website listings can be imported as new available CRM units';
 if(listing.snapshot.variants?.length>1)return 'Variable listings have multiple options. Review the options and create or link actual CRM inventory separately.';
 if(!websiteAssetType(listing.snapshot.type))return 'Unsupported website property type';
 return null;
}
export function websiteUnitInput(listing,body){
 if(!body||typeof body!=='object'||Array.isArray(body))return {error:'Invalid import details'};
 if(!Number.isSafeInteger(body.revision)||body.revision!==listing.revision)return {error:'Listing changed; refresh and review the latest details before importing',conflict:true};
 if(body.confirmedAvailable!==true)return {error:'Confirm this is available inventory and is not already in the CRM'};
 const details=body.details;
 if(!details||typeof details!=='object'||Array.isArray(details))return {error:'Review the inventory fields before importing'};
 const allowed=new Set(['estateId','blockId','assetType','areaSqm','priceMinor','bedrooms','annualRentMinor']);
 if(Object.keys(details).some(key=>!allowed.has(key)))return {error:'Unknown or controlled inventory field'};
 if(['rent','lease'].includes(listing.snapshot.status)&&(!Number.isSafeInteger(details.annualRentMinor)||details.annualRentMinor<=0))return {error:'Enter the confirmed annual rent in kobo for a rental listing'};
 return {input:{title:body.title,details}};
}
