// Missing categories are treated as property advertising for existing records/clients.
export const CONTENT_CATEGORIES=[
 {id:'property_advertisement',label:'Property advertisement',requiresEstate:true},
 {id:'corporate_announcement',label:'Corporate announcement',requiresEstate:false},
 {id:'seasons_greetings',label:"Season's greetings",requiresEstate:false},
 {id:'brand_awareness',label:'Brand awareness',requiresEstate:false},
 {id:'educational_content',label:'Educational content',requiresEstate:false},
 {id:'general_campaign',label:'General marketing campaign',requiresEstate:false},
];
export const PROPERTY_CATEGORY='property_advertisement';
export function marketingScope(category,estateId,unitId){
 const selected=CONTENT_CATEGORIES.find(c=>c.id===(category===undefined?PROPERTY_CATEGORY:category));
 if(!selected)return {error:'Choose a valid content category'};
 if(selected.requiresEstate&&!estateId)return {...selected,error:'Property advertisements require a title-cleared estate'};
 if(!selected.requiresEstate&&(estateId||unitId))return {...selected,error:'Property-linked content must be classified as a property advertisement'};
 if(unitId&&!estateId)return {...selected,error:'Select the estate for the unit'};
 return selected;
}
export function marketingReviewEvidence(scope,value){
 if(scope.error)return null;
 if(scope.requiresEstate)return typeof value==='string'&&value.trim()?value:null;
 return value&&typeof value==='object'&&!Array.isArray(value)&&value.nonPropertyConfirmed===true&&typeof value.evidence==='string'&&value.evidence.trim()?value.evidence:null;
}
