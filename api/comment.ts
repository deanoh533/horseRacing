/**
 * 클릭형 AI 코멘트 (Vercel Edge) — 실제 env·fetch를 꽂는 얇은 진입점.
 * 로직은 _lib/comment/handler.ts (`_` 폴더는 Vercel 라우트가 아님).
 */
import { handleComment } from './_lib/comment/handler';

export const config = { runtime: 'edge' };

export default function handler(req: Request): Promise<Response> {
  return handleComment(req, { env: process.env, fetch, now: () => new Date() });
}
