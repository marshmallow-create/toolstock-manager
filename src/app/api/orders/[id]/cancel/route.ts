import { auth, mutate, requestToken } from '@/lib/auth/server';
import { getDb } from '@/lib/db';
import { cancelOrder } from '@/lib/orders/write';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Form submissions come from the tool detail page; send validation errors back there.
const toolPath=(body?:Record<string,unknown>)=>typeof body?.tool_id==='string'&&UUID.test(body.tool_id)?'/tools/'+body.tool_id:'/dashboard';

export async function POST(request:Request,{params}:{params:Promise<{id:string}>}) {
 const {id}=await params;
 return mutate(request,'/dashboard',toolPath,async body=>{
  const order=await cancelOrder(getDb(),auth(),requestToken(request),id,body);
  return {body:{order},redirectTo:'/tools/'+order.tool_id+'?saved=1'};
 });
}
