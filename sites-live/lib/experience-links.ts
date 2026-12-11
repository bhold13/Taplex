export function safeExperienceLink(value: unknown) {
 const raw=String(value||"").trim();if(!raw)return "";
 if(/^\/(?!\/)[A-Za-z0-9/_?=&%.#-]*$/.test(raw)&&!/%(?:2f|5c|0[0-9a-f]|1[0-9a-f])/i.test(raw))return raw;
 try{const u=new URL(raw);if(u.protocol==="https:"&&!u.username&&!u.password&&!/[\s\\]/.test(raw))return u.href}catch{}
 throw new Error("Use an internal TapLex path or a complete HTTPS link.");
}

export function experienceLinkErrors(content: Record<string, any>) {
 const errors: Record<string,string> = {};
 const check=(key:string,value:unknown,label:string)=>{try{safeExperienceLink(value)}catch{errors[key]=`${label}: enter a complete HTTPS URL (https://example.com) or an internal TapLex path, or clear this optional field.`}};
 for(const [key,label] of [["primaryCtaUrl","Button link"],["website","Website URL"],["instagram","Instagram URL"],["ticketUrl","Ticket URL"],["destinationUrl","Destination URL"]])check(key,content[key],label);
 if(content.destinationMode && content.destinationMode!=="page"){
  const value=String(content.destinationUrl||"").trim();
  if(!value)errors.destinationUrl="Choose a TapLex page or enter the destination Website URL.";
  else if(content.destinationMode==="external"&&!value.startsWith("https://"))errors.destinationUrl="Website URL must start with https://, for example https://example.com.";
  else if(content.destinationMode==="internal"&&!value.startsWith("/"))errors.destinationUrl="Choose a TapLex page or enter its path, for example /order.";
 }
 if(Array.isArray(content.pageLinks)){
  if(content.pageLinks.length>20)errors.pageLinks="Use up to 20 additional links.";
  content.pageLinks.forEach((l:any,i:number)=>{check(`pageLink-${i}`,l.url,`Link ${i+1}`);if(!String(l.url||"").trim())errors[`pageLink-${i}`]="Add a complete HTTPS URL or remove this link.";if(!String(l.label||"").trim())errors[`pageLink-label-${i}`]="Add button text for this link.";});
 }
 if(Array.isArray(content.sections))content.sections.forEach((s:any,i:number)=>check(`section-${i}`,s.url,`Section ${i+1}${s.title?` (${s.title})`:""} link`));
 return errors;
}
