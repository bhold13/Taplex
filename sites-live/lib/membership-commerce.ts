import type Stripe from "stripe";
import { requireDatabase,runtimeEnv } from "@/lib/runtime";
import { getStripe } from "@/lib/stripe";
import { isConfiguredAdmin } from "@/lib/admin";
import { normalizeEmail } from "@/lib/security";
type Row=Record<string,any>;
export async function startMembershipCheckout(tierId:string,user:{email:string;displayName:string},origin:string){
 const db=requireDatabase();
 const tier=await db.prepare("SELECT t.*,p.name program_name,p.slug,p.status program_status,p.visibility,p.start_date,p.end_date,p.seller_profile_id,p.automatic_tax,s.owner_email,s.published seller_published,s.stripe_connected_account_id,s.stripe_payouts_status FROM membership_tiers t JOIN membership_programs p ON p.id=t.program_id LEFT JOIN profiles s ON s.id=p.seller_profile_id WHERE t.id=?").bind(tierId).first<Row>();
 if(!tier||tier.program_status!=="active"||tier.visibility!=="public"||tier.status!=="available"||!tier.seller_profile_id||!tier.seller_published)throw new Error("This membership is not available for checkout.");
 if((tier.start_date&&Date.parse(tier.start_date)>Date.now())||(tier.end_date&&Date.parse(tier.end_date)<=Date.now()))throw new Error("This membership is outside its sales dates.");
 if(!Number.isInteger(tier.price_cents)||tier.price_cents<50)throw new Error("Set a package price of at least $0.50 before checkout.");
 if(tier.max_members!==null)throw new Error("Limited-quantity memberships need availability setup before checkout.");
 const connected=tier.stripe_connected_account_id;
 if(!isConfiguredAdmin(tier.owner_email||"")&&(!connected||tier.stripe_payouts_status!=="active"))throw new Error("This seller must finish connecting payouts before accepting memberships.");
 const destination=connected&&tier.stripe_payouts_status==="active"?connected:undefined;
 const orderId=crypto.randomUUID(),email=normalizeEmail(user.email),recurring=tier.billing_type!=="one_time";
 const expires=tier.expiration_days?new Date(Date.now()+Number(tier.expiration_days)*86400000).toISOString():null;
 const termsAt=new Date().toISOString(),fulfillment=tier.physical_product==="digital"?"digital":"shipping";
 await db.prepare("INSERT INTO membership_sales (id,program_id,tier_id,email,member_name,amount_cents,billing_type,fulfillment,expires_at,terms_accepted_at) VALUES (?,?,?,?,?,?,?,?,?,?)").bind(orderId,tier.program_id,tierId,email,user.displayName,tier.price_cents,tier.billing_type,fulfillment,expires,termsAt).run();
 const feeBps=Math.max(0,Math.min(3000,Number(runtimeEnv.TAPLEX_PLATFORM_FEE_BPS)||0));
 const metadata={source:"taplex-membership",membershipSaleId:orderId,programId:tier.program_id,tierId};
 const params:Stripe.Checkout.SessionCreateParams={
   mode:recurring?"subscription":"payment",customer_email:email,customer_creation:recurring?undefined:"always",
   success_url:origin+"/member/"+orderId+"?payment=processing",cancel_url:origin+"/m/"+tier.slug,
   allow_promotion_codes:true,automatic_tax:{enabled:Boolean(tier.automatic_tax)},metadata,
   shipping_address_collection:fulfillment==="shipping"?{allowed_countries:["US"]}:undefined,
   line_items:[{quantity:1,price_data:{currency:"usd",unit_amount:tier.price_cents,
    recurring:recurring?{interval:tier.billing_type==="yearly"?"year":"month",interval_count:tier.billing_type==="quarterly"?3:1}:undefined,
    product_data:{name:tier.program_name+" · "+tier.name,description:tier.physical_product==="digital"?"Digital membership":tier.physical_product+" included with initial membership; US shipping included",metadata:{tierId,programId:tier.program_id,productId:tier.product_id||""}}}}],
 };
 if(recurring)params.subscription_data={metadata,transfer_data:destination?{destination}:undefined,application_fee_percent:destination?feeBps/100:undefined};
 else params.payment_intent_data={metadata,transfer_data:destination?{destination}:undefined,application_fee_amount:destination?Math.round(tier.price_cents*feeBps/10000):undefined};
 try{const session=await getStripe().checkout.sessions.create(params,{idempotencyKey:"membership-"+orderId});if(!session.url)throw new Error("No checkout URL.");
 await db.prepare("UPDATE membership_sales SET session_id=? WHERE id=?").bind(session.id,orderId).run();return session.url;
 }catch(e){console.error("Membership checkout unavailable",e);throw new Error("Membership checkout could not start. No membership has been activated.");}
}
function reference(value:unknown):string|null{return typeof value==="string"?value:value&&typeof value==="object"&&"id" in value?String(value.id):null}
function periodEnd(subscription:Stripe.Subscription){const items=subscription.items.data as unknown as {current_period_end?:number}[];const seconds=Math.max(0,...items.map(i=>i.current_period_end||0));return seconds?new Date(seconds*1000).toISOString():null;}
export async function fulfillMembership(session:Stripe.Checkout.Session){
 if(session.metadata?.source!=="taplex-membership"||!["paid","no_payment_required"].includes(session.payment_status))return;
 const db=requireDatabase(),orderId=session.metadata.membershipSaleId;
 const sale=await db.prepare("SELECT * FROM membership_sales WHERE id=?").bind(orderId).first<Row>();
 if(!sale||(sale.session_id&&sale.session_id!==session.id))throw new Error("Membership order mismatch.");
 if(sale.status==="paid"||sale.status==="refunded")return;
 const subscriptionId=reference(session.subscription),customerId=reference(session.customer);
 let expires=sale.expires_at;
 if(subscriptionId){const sub=await getStripe().subscriptions.retrieve(subscriptionId);expires=periodEnd(sub);if(!expires)throw new Error("Subscription period missing.");}
 const member=await db.prepare("SELECT id FROM taplex_users WHERE email=?").bind(sale.email).first<{id:string}>();
 const shipping=JSON.stringify((session as unknown as Row).collected_information?.shipping_details||(session as unknown as Row).shipping_details||{});
 await db.batch([
  db.prepare("INSERT OR IGNORE INTO memberships (id,program_id,tier_id,member_user_id,member_name,email,status,expires_at,stripe_customer_id,stripe_subscription_id,terms_accepted_at) VALUES (?,?,?,?,?,?,'active',?,?,?,?)").bind(orderId,sale.program_id,sale.tier_id,member?.id||null,sale.member_name,sale.email,expires,customerId,subscriptionId,sale.terms_accepted_at),
  db.prepare("UPDATE membership_sales SET status='paid',session_id=?,subscription_id=?,payment_intent_id=?,amount_cents=?,shipping_json=? WHERE id=? AND status<>'refunded'").bind(session.id,subscriptionId,reference(session.payment_intent),session.amount_total||0,shipping,orderId),
 ]);
}
export async function processMembershipWebhook(event:Stripe.Event):Promise<boolean>{
 const object=event.data.object as unknown as Row,db=requireDatabase();
 if(event.type.startsWith("checkout.session.")&&object.metadata?.source==="taplex-membership"){
  if(event.type==="checkout.session.completed"||event.type==="checkout.session.async_payment_succeeded")await fulfillMembership(event.data.object as Stripe.Checkout.Session);
  if(event.type==="checkout.session.expired")await db.prepare("UPDATE membership_sales SET status='expired' WHERE id=? AND status='pending'").bind(object.metadata.membershipSaleId).run();
  return true;
 }
 let subId:string|null=null;
 if(event.type.startsWith("customer.subscription."))subId=object.id;
 else if(event.type==="invoice.paid"||event.type==="invoice.payment_failed")subId=reference(object.parent?.subscription_details?.subscription);
 if(subId){
  const sale=await db.prepare("SELECT id,status FROM membership_sales WHERE subscription_id=? OR id=? LIMIT 1").bind(subId,object.metadata?.membershipSaleId||"").first<Row>();
  if(!sale)return false;
  const sub=await getStripe().subscriptions.retrieve(subId),expires=periodEnd(sub);
  const status=sale.status==="refunded"?"suspended":sub.status==="active"?"active":sub.status==="canceled"?"expired":"inactive";
  await db.prepare("UPDATE memberships SET status=?,expires_at=COALESCE(?,expires_at),updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(status,expires,sale.id).run();return true;
 }
 if(event.type==="charge.refunded"&&object.refunded){
  const paymentIntent=reference(object.payment_intent);if(!paymentIntent)return false;
  const sale=await db.prepare("SELECT id FROM membership_sales WHERE payment_intent_id=?").bind(paymentIntent).first<{id:string}>();if(!sale)return false;
  await db.batch([db.prepare("UPDATE membership_sales SET status='refunded' WHERE id=?").bind(sale.id),db.prepare("UPDATE memberships SET status='suspended',updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(sale.id)]);return true;
 }
 return false;
}
