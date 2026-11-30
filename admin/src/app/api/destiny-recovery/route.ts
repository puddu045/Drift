export const maxDuration = 60;
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== 'Bearer ' + secret) return new Response(null,{status:401});
  const response = await fetch(process.env.NEXT_PUBLIC_API_URL + '/destiny/recovery',{
    method:'POST',headers:{Authorization:'Bearer '+secret},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(55000),
  });
  return new Response(null,{status:response.ok?204:502});
}
