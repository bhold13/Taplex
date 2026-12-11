export type LayoutBlock = {id:string;label:string};
export function experienceBlocks(content:Record<string,any>,type="general"):LayoutBlock[] {
  if (["music","product"].includes(type)) return [{id:"signup",label:"Signup form"},{id:"content",label:type==="music"?"Music & release content":"Product story"},{id:"links",label:"Additional link buttons"},{id:"connections",label:"Connected features"}];
  return [{id:"header",label:"Client logo & title"},{id:"signup",label:"Signup form"},{id:"details",label:"Description & details"},
    ...(Array.isArray(content.sections)?content.sections.map((s:any)=>({id:"section:"+s.id,label:s.title||s.type||"Content section"})):[]),
    {id:"cta",label:"Website / signup button"},{id:"contacts",label:"Contact & social links"},{id:"links",label:"Additional link buttons"},{id:"connections",label:"Connected features"}];
}
export function orderedExperienceBlocks(content:Record<string,any>,type="general") {
  const blocks=experienceBlocks(content,type),map=new Map(blocks.map(b=>[b.id,b]));
  const saved=Array.isArray(content.layoutOrder)?content.layoutOrder:[];
  const ids=[...new Set([...saved,...blocks.map(b=>b.id)])];
  return ids.flatMap(id=>map.has(id)?[map.get(id)!]:[]);
}
