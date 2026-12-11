export const SIGNUP_SOCIALS = [
  {id:"instagram",label:"Instagram handle"},{id:"tiktok",label:"TikTok handle"},
  {id:"facebook",label:"Facebook profile"},{id:"linkedin",label:"LinkedIn profile"},
  {id:"youtube",label:"YouTube channel"},{id:"x",label:"X handle"},
] as const;
export type SignupQuestion={id:string;label:string;type:"dropdown"|"text"|"textarea"|"radio"|"checkboxes";required:boolean;options:string[];exclusiveOptions?:string[]};
export type SignupAnswer={id:string;label:string;value:string|string[]};
export function signupSocialFields(value:unknown):string[]{return Array.isArray(value)?SIGNUP_SOCIALS.filter(s=>value.includes(s.id)).map(s=>s.id):[];}
export function signupQuestions(value:unknown):SignupQuestion[]{
  if(!Array.isArray(value))return [];
  if(value.length>10)throw new Error("Add up to 10 signup questions.");
  const ids=new Set<string>();
  return value.map((row,index)=>{
    if(!row||typeof row!=="object")throw new Error("Add a valid signup question.");
    const id=String(row.id||"");if(!/^[A-Za-z0-9_-]{1,80}$/.test(id)||ids.has(id))throw new Error("Add a unique ID for each signup question.");ids.add(id);
    const label=String(row.label||"").trim();if(!label||label.length>180)throw new Error(`Add a question label (up to 180 characters) for question ${index+1}.`);
    const type=["dropdown","text","textarea","radio","checkboxes"].includes(row.type)?row.type:"text";
    const options=[...new Set<string>((Array.isArray(row.options)?row.options:[]).map((s:unknown)=>String(s).trim()).filter(Boolean))];
    if((type==="dropdown"||type==="radio"||type==="checkboxes")&&(!options.length||options.length>30||options.some(s=>s.length>120)))throw new Error(`Add 1–30 choices (up to 120 characters each) for “${label}”.`);
    return {id,label,type,required:row.required===true,options:type==="dropdown"||type==="radio"||type==="checkboxes"?options:[],exclusiveOptions:type==="checkboxes"&&Array.isArray(row.exclusiveOptions)?row.exclusiveOptions.filter((x:unknown)=>typeof x==="string"&&options.includes(x)):[]};
  });
}
export function signupResponses(content:Record<string,unknown>,raw:Record<string,unknown>){
  const source=raw.socials&&typeof raw.socials==="object"?raw.socials as Record<string,unknown>:{};
  const socials:SignupAnswer[]=signupSocialFields(content.captureSocials).flatMap(id=>{
    const value=typeof source[id]==="string"?(source[id] as string).trim():"";
    if(value.length>200||/[\r\n]/.test(value))throw new Error("Add a social handle or profile link up to 200 characters.");
    return value?[{id,label:SIGNUP_SOCIALS.find(s=>s.id===id)!.label,value}]:[];
  });
  const answers=raw.answers&&typeof raw.answers==="object"?raw.answers as Record<string,unknown>:{};
  const questions=signupQuestions(content.signupQuestions).map(q=>{
    if(q.type==="checkboxes"){
      const input=answers[q.id];
      if(input!==undefined&&(!Array.isArray(input)||input.length>30||input.some(v=>typeof v!=="string")))throw new Error(`Please choose listed options for “${q.label}”.`);
      const value=[...new Set<string>(Array.isArray(input)?input:[])];
      if(q.required&&!value.length)throw new Error(`Please answer “${q.label}”.`);
      if(value.some(v=>!q.options.includes(v)))throw new Error(`Please choose listed options for “${q.label}”.`);
      if(value.length>1&&value.some(v=>q.exclusiveOptions?.includes(v)))throw new Error(`Please choose either “${q.exclusiveOptions![0]}” or your preferred update channels.`);
      return {id:q.id,label:q.label,value};
    }
    const value=typeof answers[q.id]==="string"?(answers[q.id] as string).trim():"";
    if(q.required&&!value)throw new Error(`Please answer “${q.label}”.`);
    if(value.length>(q.type==="textarea"?2000:500))throw new Error(`Please shorten your answer to “${q.label}”.`);
    if(value&&(q.type==="dropdown"||q.type==="radio")&&!q.options.includes(value))throw new Error(`Please choose a listed option for “${q.label}”.`);
    return {id:q.id,label:q.label,value};
  });
  return {socials,questions};
}
export function signupResponseText(value:unknown):string {
  let data=value;try{if(typeof value==="string")data=JSON.parse(value);}catch{return "";}
  if(!data||typeof data!=="object")return "";
  const r=data as {socials?:SignupAnswer[];questions?:SignupAnswer[]};
  return [...(Array.isArray(r.socials)?r.socials:[]),...(Array.isArray(r.questions)?r.questions:[])].map(a=>`${a.label}: ${Array.isArray(a.value)?a.value.length?a.value.join("; "):"Not answered":a.value||"Not answered"}`).join("\n");
}
