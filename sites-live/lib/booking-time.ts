/** Convert a wall-clock date/time to an instant; reject nonexistent DST times. */
export function zonedTime(date:string,time:string,timezone:string){
 const desired=Date.parse(`${date}T${time}:00Z`);if(!Number.isFinite(desired))throw new Error("Invalid booking date or time.");
 const format=new Intl.DateTimeFormat("en-CA",{timeZone:timezone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
 let instant=desired;
 for(let i=0;i<4;i++){const p=Object.fromEntries(format.formatToParts(new Date(instant)).map(p=>[p.type,p.value]));const wall=Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`);const difference=desired-wall;if(difference===0)return instant;instant+=difference;}
 throw new Error("This local time does not exist because of a daylight-saving change.");
}
export function dateInZone(instant:Date,timezone:string){const p=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:timezone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(instant).map(p=>[p.type,p.value]));return `${p.year}-${p.month}-${p.day}`;}
