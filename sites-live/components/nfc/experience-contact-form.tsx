"use client";
import { SIGNUP_SOCIALS, type SignupQuestion } from "@/lib/experience-signup-fields";
import { useState, type FormEvent } from "react";
type Props={slug:string;title:string;email?:boolean;phone?:boolean;nameRequired?:boolean;contactRequired?:boolean;emailRequired?:boolean;phoneRequired?:boolean;showMessage?:boolean;nameLabel?:string;emailLabel?:string;phoneLabel?:string;heading?:string;buttonLabel?:string;successMessage?:string;socials?:string[];questions?:SignupQuestion[];preview?:boolean};
export default function ExperienceContactForm({slug,title,email=true,phone=true,nameRequired=true,contactRequired=true,emailRequired=false,phoneRequired=false,showMessage=true,nameLabel,emailLabel,phoneLabel,heading,buttonLabel,successMessage,socials=[],questions=[],preview=false}:Props){
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[sent,setSent]=useState(false),[selected,setSelected]=useState<Record<string,string[]>>({});
  function toggle(q:SignupQuestion,option:string,checked:boolean){setSelected(current=>{
    const prior=current[q.id]||[];
    const next=!checked?prior.filter(v=>v!==option):q.exclusiveOptions?.includes(option)?[option]:[...prior.filter(v=>!q.exclusiveOptions?.includes(v)),option];
    return {...current,[q.id]:next};
  });}
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(preview||busy)return;
    const f=new FormData(event.currentTarget);setError("");
    const missing=questions.find(q=>q.type==="checkboxes"&&q.required&&!f.getAll("question-"+q.id).length);
    if(missing){setError(`Please answer “${missing.label}”.`);return;}
    setBusy(true);
    try{
      const r=await fetch("/api/experiences/contacts",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({slug,name:f.get("name"),email:f.get("email"),phone:f.get("phone"),message:f.get("message"),company:f.get("company"),socials:Object.fromEntries(socials.map(id=>[id,f.get("social-"+id)])),answers:Object.fromEntries(questions.map(q=>[q.id,q.type==="checkboxes"?f.getAll("question-"+q.id):f.get("question-"+q.id)])),consent:f.get("consent")==="on"})});
      const d=await r.json() as {error?:string};if(!r.ok)throw new Error(d.error||"Please try again.");setSent(true);
    }catch(e){setError(e instanceof Error?e.message:"Please try again.");}finally{setBusy(false);}
  }
  return <section className="experience-body experience-signup" aria-label="Client signup form"><h2>{heading||"Stay connected"}</h2>{preview?<p>Preview only. Submissions are disabled.</p>:null}{sent?<p role="status">{successMessage||"Thank you! Your details have been shared with the client."}</p>:<form onSubmit={submit}>
    <label>{nameLabel||"Your name"}{nameRequired?" *":" (optional)"}<input name="name" autoComplete="name" maxLength={120} required={nameRequired} disabled={preview}/></label>
    {email?<label>{emailLabel||"Email address"}{emailRequired||(contactRequired&&!phone)?" *":" (optional)"}<input name="email" type="email" autoComplete="email" maxLength={254} required={emailRequired||(contactRequired&&!phone)} disabled={preview}/></label>:null}
    {phone?<label>{phoneLabel||"Phone number"}{phoneRequired||(contactRequired&&!email)?" *":" (optional)"}<input name="phone" type="tel" autoComplete="tel" maxLength={60} required={phoneRequired||(contactRequired&&!email)} disabled={preview}/></label>:null}
    {contactRequired&&email&&phone&&!emailRequired&&!phoneRequired?<small>Provide an email address or phone number, or both.</small>:null}
    {questions.map(q=>q.type==="radio"||q.type==="checkboxes"?<fieldset className="signup-question" key={q.id}><legend>{q.label}{q.required?" *":" (optional)"}</legend>{q.type==="checkboxes"?<small>Select all that apply.</small>:null}{q.options.map(o=><label className="experience-check" key={o}><input type={q.type==="checkboxes"?"checkbox":"radio"} name={"question-"+q.id} value={o} required={q.type==="radio"&&q.required} disabled={preview} {...(q.type==="checkboxes"?{checked:(selected[q.id]||[]).includes(o),onChange:(e:React.ChangeEvent<HTMLInputElement>)=>toggle(q,o,e.target.checked)}:{})}/><span>{o}</span></label>)}</fieldset>:<label key={q.id}>{q.label}{q.required?" *":" (optional)"}{q.type==="dropdown"?<select name={"question-"+q.id} defaultValue="" required={q.required} disabled={preview}><option value="">Choose an option</option>{q.options.map(o=><option key={o} value={o}>{o}</option>)}</select>:q.type==="textarea"?<textarea name={"question-"+q.id} maxLength={2000} rows={4} required={q.required} disabled={preview}/>:<input name={"question-"+q.id} maxLength={500} required={q.required} disabled={preview}/>}</label>)}
    {socials.length?<fieldset className="signup-question"><legend>Social media (optional)</legend>{SIGNUP_SOCIALS.filter(s=>socials.includes(s.id)).map(s=><label key={s.id}>{s.label}<input name={"social-"+s.id} maxLength={200} placeholder={s.id==="instagram"?"@yourhandle":"Handle or profile link"} autoCapitalize="none" autoCorrect="off" disabled={preview}/></label>)}</fieldset>:null}
    {showMessage?<label>Message (optional)<textarea name="message" rows={3} maxLength={2000} disabled={preview}/></label>:null}
    <div className="experience-honeypot" aria-hidden="true"><label>Company<input name="company" autoComplete="off" tabIndex={-1}/></label></div>
    <label className="experience-check"><input name="consent" type="checkbox" required disabled={preview}/><span>I agree to share these details with {title} so they can contact me about this signup or inquiry. {questions.some(q=>q.options.includes("No marketing updates"))?"Marketing updates follow my selections above.":""}</span></label>
    {error?<p role="alert">{error}</p>:null}<button className="experience-cta" type="submit" disabled={busy||preview}>{busy?"Submitting…":buttonLabel||"Sign up"}</button>
  </form>}</section>;
}
