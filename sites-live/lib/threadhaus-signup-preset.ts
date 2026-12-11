import { requireDatabase } from "@/lib/runtime";
import type { SignupQuestion } from "@/lib/experience-signup-fields";
// Authorized Thread Haus intake setup, separate from schema migrations. The
// version is preserved by editor saves so later owner edits are never replaced.
export const THREADHAUS_SIGNUP_VERSION="threadhaus-makers-2026-11-v2";
export const THREADHAUS_EXPERIENCE_ID="b0e942b1-8c8c-4182-a761-7ac767fad66f";
export const THREADHAUS_QUESTIONS:SignupQuestion[]=[
 {id:"threadhaus-referral",label:"4. How did you hear about Thread Haus Makers Atelier?",type:"checkboxes",required:true,options:["Instagram / Social Media","Friend or family","Walking or driving by","Community event","Partner organization","Other"]},
 {id:"threadhaus-purpose",label:"5. What brings you to Thread Haus?",type:"checkboxes",required:true,options:["Shop sustainable fashion","Learn new creative skills","Attend workshops and events","Explore sewing or production services","Volunteer or give back","Sell my products","Collaborate or partner","Just exploring!"]},
 {id:"threadhaus-services",label:"6. Which services are you interested in?",type:"checkboxes",required:false,options:["Alterations and clothing repairs","Custom clothing and design","Upcycling and garment remixes","Sewing and manufacturing","Screen printing and customization","Sustainable fashion shopping","Private workshops and group experiences","Textile recycling or donations"]},
 {id:"threadhaus-workshops",label:"7. Which workshops or activities would you like to participate in?",type:"checkboxes",required:false,options:["Beginner sewing classes","Intermediate sewing and patternmaking","Upcycling and denim workshops","Fashion design and garment construction","Printing and customization","Creative Nights / art workshops","Kids and teen creative workshops","Clothing swaps and community events","Business and entrepreneurship workshops"]},
 {id:"threadhaus-involvement",label:"8. How would you like to get involved with the Makers Atelier?",type:"checkboxes",required:false,options:["Attend events","Become a workshop participant","Teach or host a workshop","Volunteer","Become a retail vendor","Offer my creative services","Sponsor or donate","Explore a business partnership","Join the team / internship opportunities"]},
 {id:"threadhaus-availability",label:"9. When are you generally available for workshops or events?",type:"checkboxes",required:false,options:["Weekday mornings","Weekday afternoons","Weekday evenings","Saturday","Sunday"]},
 {id:"threadhaus-project",label:"10. Tell us about a project, service, or collaboration you're interested in.",type:"textarea",required:false,options:[]},
 {id:"threadhaus-updates",label:"11. Would you like to receive updates about workshops, events, product drops, and community opportunities?",type:"checkboxes",required:false,options:["Yes, email updates","Yes, SMS updates","No marketing updates"],exclusiveOptions:["No marketing updates"]},
];
export function threadHausSignupContent(current:Record<string,any>){return {...current,
 signupPresetVersion:THREADHAUS_SIGNUP_VERSION,contactCapture:true,captureEmail:true,capturePhone:true,captureNameRequired:true,captureEmailRequired:true,capturePhoneRequired:true,captureContactRequired:false,captureMessage:false,
 captureNameLabel:"1. What is your full name?",captureEmailLabel:"2. What is your email address?",capturePhoneLabel:"3. What is your phone number?",
 captureHeading:"Thread Haus Makers Atelier Sign-Up",captureButtonLabel:"Submit signup",captureSuccess:"Thank you for connecting with Thread Haus Makers Atelier! Your signup has been received.",
 captureSocials:Array.isArray(current.captureSocials)&&current.captureSocials.length?current.captureSocials:["instagram"],signupQuestions:THREADHAUS_QUESTIONS,
 destinationMode:"page",layoutOrder:["header","signup","details","cta","contacts","connections"],
};}
export async function applyThreadHausSignupPreset(row:Record<string,unknown>){
 if(row.id!==THREADHAUS_EXPERIENCE_ID||row.slug!=="threadhaus-grand-opening"||row.owner_user_id!=="eace105c-1d58-4675-80c0-5d5c0827215d")return row;
 const old=String(row.content_json||"{}"),content=JSON.parse(old);
 if(content.signupPresetVersion===THREADHAUS_SIGNUP_VERSION)return row;
 const next=JSON.stringify(threadHausSignupContent(content));
 const result=await requireDatabase().prepare("UPDATE experiences SET content_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND content_json=?").bind(next,THREADHAUS_EXPERIENCE_ID,old).run();
 if(result.meta?.changes)return {...row,content_json:next};
 // Another request/editor saved first. Never overwrite that newer state here.
 return await requireDatabase().prepare("SELECT e.*,u.email owner_email FROM experiences e JOIN taplex_users u ON u.id=e.owner_user_id WHERE e.id=?").bind(THREADHAUS_EXPERIENCE_ID).first<Record<string,unknown>>()||row;
}
