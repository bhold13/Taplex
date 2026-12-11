import { getTapLexUser } from "@/app/user-auth";
import { ensureDatabaseSchema } from "@/lib/database";
import { startMembershipCheckout } from "@/lib/membership-commerce";
import { enforceRateLimit } from "@/lib/taplex-auth";
export const dynamic="force-dynamic";
export async function POST(request:Request){
 const origin=new URL(request.url).origin;
 if((request.headers.get("origin")&&request.headers.get("origin")!==origin)||request.headers.get("sec-fetch-site")==="cross-site")return Response.json({error:"Cross-site checkout rejected."},{status:403});
 const user=await getTapLexUser();if(!user)return Response.json({error:"Sign in to keep your membership in your wallet.",signIn:true},{status:401});
 try{await ensureDatabaseSchema();await enforceRateLimit("membership-checkout:"+user.email,12);const body=await request.json() as {acceptTerms?:boolean;tierId?:string};if(body.acceptTerms!==true)throw new Error("Accept the membership terms to continue.");const url=await startMembershipCheckout(String(body.tierId||""),user,origin);return Response.json({url});}
 catch(e){return Response.json({error:e instanceof Error?e.message:"Checkout unavailable."},{status:400})}
}
