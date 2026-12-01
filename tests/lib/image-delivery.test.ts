import {beforeEach,it,expect,vi} from 'vitest';
import sharp from 'sharp';
const m=vi.hoisted(()=>({subscribe:vi.fn(),upload:vi.fn(),consume:vi.fn(),refund:vi.fn(),vision:vi.fn(),scene:vi.fn()}));
vi.mock('@fal-ai/client',()=>({fal:{config:vi.fn(),subscribe:m.subscribe}}));
vi.mock('@supabase/supabase-js',()=>({createClient:()=>({storage:{from:()=>({upload:m.upload,getPublicUrl:()=>({data:{publicUrl:'https://storage.test/valid.png'}})})}})}));
vi.mock('@anthropic-ai/sdk',()=>({default:class{messages={create:(params:{tools?:unknown})=>params.tools?m.vision(params):m.scene(params)};}}));
vi.mock('@/lib/auth',()=>({requireAuth:async()=>({userId:'owner'})}));
vi.mock('@/lib/image-quota',()=>({consumeImageCredit:m.consume,refundImageCredit:m.refund}));
vi.mock('@/lib/validations',async original=>({...await original<object>(),rateLimit:()=>true}));
import {generateAndUploadFromPrompt,generateAndUploadImage} from '@/lib/image-gen';
import {POST} from '@/app/api/images/generate-ai/route';
function verdict(matches:boolean,caption:boolean){
 return {content:[{type:'tool_use',name:'inspect_illustration',input:{visible_scene_matches:matches,uses_caption:caption,correction:'Show two friends in conversation.'}}]};
}
let blank:Buffer,valid:Buffer;
beforeEach(async()=>{
 vi.resetAllMocks();vi.stubEnv('FAL_KEY','fixture');vi.stubEnv('ANTHROPIC_API_KEY','fixture');vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','https://storage.test');vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY','fixture');
 m.scene.mockResolvedValue({content:[{type:'text',text:'A phone peeks out beneath a sofa cushion.'}]});
 m.vision.mockResolvedValue(verdict(true,false));
 blank=await sharp({create:{width:256,height:256,channels:3,background:'black'}}).png().toBuffer();
 valid=await sharp({create:{width:256,height:256,channels:3,background:'white'}}).composite([{input:Buffer.from('<svg width="256" height="256"><circle cx="128" cy="128" r="60" fill="blue"/></svg>')}]).png().toBuffer();
 m.subscribe.mockResolvedValue({data:{images:[{url:'https://provider.test/image'}]}});m.upload.mockResolvedValue({error:null});m.consume.mockResolvedValue({ok:true,source:'credits',amountUsed:5});m.refund.mockResolvedValue(undefined);
 vi.stubGlobal('fetch',vi.fn().mockImplementation(async()=>new Response(Uint8Array.from(blank))));
});
it.each(['prompt','card'])('retries one black output and uploads only validated replacement for %s generation',async type=>{
 vi.mocked(fetch).mockResolvedValueOnce(new Response(Uint8Array.from(blank))).mockResolvedValueOnce(new Response(Uint8Array.from(valid)));
 const url=type==='prompt'?await generateAndUploadFromPrompt('owner','room'):await generateAndUploadImage('owner','habitación','room');
 expect(url).toContain('valid.png');expect(m.subscribe).toHaveBeenCalledTimes(2);expect(m.upload).toHaveBeenCalledTimes(1);expect(m.upload.mock.calls[0][1].equals(valid)).toBe(true);
});
it.each(['credits','monthly'])('refunds %s balance once when both attempts are blank, never returns or stores a URL',async source=>{
 m.consume.mockResolvedValue({ok:true,source,amountUsed:5});
 const r=await POST(new Request('https://app.test/api/images/generate-ai',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({front:'habitación',tier:'premium'})}));
 expect(r.status).toBe(500);expect((await r.json()).imageUrl).toBeUndefined();expect(m.subscribe).toHaveBeenCalledTimes(2);expect(m.upload).not.toHaveBeenCalled();expect(m.refund).toHaveBeenCalledExactlyOnceWith('owner',source,5,expect.any(Object));
});
it('does not deliver a wrong-meaning image when the corrected attempt is blank',async()=>{
 vi.stubEnv('ANTHROPIC_API_KEY','fixture');m.vision.mockResolvedValueOnce(verdict(false,false));
 vi.mocked(fetch).mockResolvedValueOnce(new Response(Uint8Array.from(valid))).mockResolvedValueOnce(new Response(Uint8Array.from(blank)));
 await expect(generateAndUploadImage('owner','habitación','room')).rejects.toThrow();expect(m.subscribe).toHaveBeenCalledTimes(2);expect(m.upload).not.toHaveBeenCalled();
});
it('shares a two-call ceiling between blank retries and semantic review',async()=>{
 vi.stubEnv('ANTHROPIC_API_KEY','fixture');m.vision.mockResolvedValueOnce(verdict(false,false));
 vi.mocked(fetch).mockResolvedValueOnce(new Response(Uint8Array.from(blank))).mockResolvedValueOnce(new Response(Uint8Array.from(valid)));
 await expect(generateAndUploadImage('owner','habitación','room')).rejects.toThrow();expect(m.subscribe).toHaveBeenCalledTimes(2);expect(m.upload).not.toHaveBeenCalled();
});

it.each([['quick','fal-ai/flux-2/klein/9b'],['premium','fal-ai/flux-2']])('renders the visual scene instead of sending the translation to %s', async (tier, endpoint) => {
 vi.stubEnv('IMAGE_PROMPT_VERSION','v2');
 vi.mocked(fetch).mockResolvedValueOnce(new Response(Uint8Array.from(valid)));
 const response = await POST(new Request('https://app.test/api/images/generate-ai',{method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify({front:'Mi teléfono está debajo del cojín.',back:'My phone is under the cushion.',tier})}));
 expect(response.status).toBe(200);
 expect((await response.json()).tier).toBe(tier);
 expect(m.subscribe).toHaveBeenCalledWith(endpoint,{input:expect.objectContaining({prompt:'A single wordless illustration. A phone peeks out beneath a sofa cushion.'})});
});

it.each(['quick','premium'])('rejects caption-only artwork and refunds the actual %s price', async tier => {
 const amount=tier==='premium'?5:1;
 m.consume.mockResolvedValue({ok:true,source:'monthly',amountUsed:amount});
 m.vision.mockResolvedValue(verdict(true,true));
 vi.mocked(fetch).mockImplementation(async()=>new Response(Uint8Array.from(valid)));
 const r=await POST(new Request('https://app.test/api/images/generate-ai',{method:'POST',body:JSON.stringify({front:'Pero te voy a decir una vaina.',back:'But I’m going to tell you something.',tier})}));
 expect(r.status).toBe(500);
 expect(m.subscribe).toHaveBeenCalledTimes(2);
 expect(m.upload).not.toHaveBeenCalled();
 expect(m.refund).toHaveBeenCalledExactlyOnceWith('owner','monthly',amount,expect.any(Object));
});

it.each(['error','malformed','missing'])('never approves or charges for an unverified result (%s)', async mode => {
 if(mode==='error')m.vision.mockRejectedValue(new Error('timeout'));
 if(mode==='malformed')m.vision.mockResolvedValue({content:[]});
 if(mode==='missing')vi.stubEnv('ANTHROPIC_API_KEY','');
 vi.mocked(fetch).mockResolvedValueOnce(new Response(Uint8Array.from(valid)));
 const r=await POST(new Request('https://app.test/api/images/generate-ai',{method:'POST',body:JSON.stringify({front:'habitación',tier:'premium'})}));
 expect(r.status).toBe(500);expect(m.upload).not.toHaveBeenCalled();
 expect(m.subscribe).toHaveBeenCalledTimes(mode==='missing'?0:1);
 expect(m.refund).toHaveBeenCalledExactlyOnceWith('owner','credits',5,expect.any(Object));
});

it('reviews custom artwork against the original card too', async () => {
 m.vision.mockResolvedValueOnce(verdict(false,true));
 vi.mocked(fetch).mockImplementation(async()=>new Response(Uint8Array.from(valid)));
 const r=await POST(new Request('https://app.test/api/images/generate-ai',{method:'POST',body:JSON.stringify({front:'Una vaina',back:'A thing',customPrompt:'Two friends',tier:'premium'})}));
 expect(r.status).toBe(200);expect(m.subscribe).toHaveBeenCalledTimes(2);expect(m.upload).toHaveBeenCalledTimes(1);
 expect(m.vision.mock.calls[0][0].messages[0].content[1].text).toContain('Una vaina');
 expect(m.refund).not.toHaveBeenCalled();
});
