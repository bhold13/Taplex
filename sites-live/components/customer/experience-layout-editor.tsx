"use client";
import { orderedExperienceBlocks } from "@/lib/experience-layout";
export default function ExperienceLayoutEditor({content,onChange,type="general"}:{content:Record<string,any>;onChange:(key:string,value:any)=>void;type?:string}) {
  const blocks=orderedExperienceBlocks(content,type);
  function move(from:number,to:number){if(to<0||to>=blocks.length)return;const ids=blocks.map(b=>b.id),[id]=ids.splice(from,1);ids.splice(to,0,id);onChange("layoutOrder",ids);}
  return <section className="experience-layout-editor"><h3>Arrange your experience page</h3><p>Move blocks up or down, or drag them into place. The signup form starts near the top. Save changes to apply your layout.</p>
    <ol>{blocks.map((b,i)=><li key={b.id} draggable onDragStart={e=>e.dataTransfer.setData("text/plain",String(i))} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const from=Number(e.dataTransfer.getData("text/plain"));if(Number.isInteger(from)&&from>=0&&from<blocks.length)move(from,i);}}><span>⠿ {b.label}{b.id==="signup"&&!content.contactCapture?" (form off)":""}</span><div><button type="button" aria-label={`Move ${b.label} up`} disabled={i===0} onClick={()=>move(i,i-1)}>↑</button><button type="button" aria-label={`Move ${b.label} down`} disabled={i===blocks.length-1} onClick={()=>move(i,i+1)}>↓</button></div></li>)}</ol>
    <button type="button" onClick={()=>onChange("layoutOrder",[])}>Reset layout</button>
    {!["music","product"].includes(type)?<div className="experience-grid"><label>Logo alignment<select value={content.logoAlignment||"center"} onChange={e=>onChange("logoAlignment",e.target.value)}><option value="center">Centered</option><option value="left">Left aligned</option></select></label><label>Logo size<select value={content.logoSize||"medium"} onChange={e=>onChange("logoSize",e.target.value)}><option value="small">Small</option><option value="medium">Medium</option><option value="large">Large</option></select></label></div>:null}
    <p>“Powered by TapLex” always stays at the bottom.</p>
  </section>;
}
