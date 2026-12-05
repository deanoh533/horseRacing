import { Bot } from 'lucide-react';
import { useRaceComment, useCreateRaceComment } from '../lib/queries';

interface Props {
  rcDate: number;
  meet: number;
  rcNo: number;
  hasReasons: boolean;
}

export function AiSummaryBox({ rcDate, meet, rcNo, hasReasons }: Props) {
  const { data: comment, isLoading } = useRaceComment(rcDate, meet, rcNo);
  const create = useCreateRaceComment();
  const hasKey = !!localStorage.getItem('kra_sync_key');
  const make = () => create.mutate({ race_date: rcDate, meet, rc_no: rcNo });

  const button = (label: string) => (
    <button
      onClick={make}
      disabled={create.isPending}
      className="text-xs px-2 py-1 rounded border border-[var(--color-accent-pink)] text-[var(--color-accent-pink)] disabled:opacity-50"
    >
      {create.isPending ? '만드는 중…' : label}
    </button>
  );

  let content;
  if (isLoading) {
    content = <span className="text-[var(--color-text-disabled)]">불러오는 중…</span>;
  } else if (comment) {
    content = (
      <div className="space-y-2">
        <div className="whitespace-pre-wrap">{comment.body}</div>
        <div className="flex items-center gap-2 text-[10px] text-[var(--color-text-disabled)]">
          <span>경주 전 기준 · {new Date(comment.created_at).toLocaleString('ko-KR')} 생성</span>
          {hasKey && button('다시 만들기')}
        </div>
      </div>
    );
  } else if (!hasReasons) {
    content = <span className="text-[var(--color-text-disabled)]">이 경주는 이유 데이터가 없어요</span>;
  } else if (!hasKey) {
    content = (
      <span className="text-[var(--color-text-disabled)]">설정탭에서 암구호를 입력하면 만들 수 있어요</span>
    );
  } else {
    content = button('AI 코멘트 만들기');
  }

  return (
    <div className="bg-[var(--color-bg-surface)] rounded-xl p-4 border border-[var(--color-bg-elevated)] flex items-start gap-3">
      <Bot className="w-5 h-5 text-[var(--color-accent-pink)] flex-shrink-0 mt-0.5" />
      <div className="text-sm flex-1">
        <span className="text-[var(--color-accent-pink)] font-semibold">AI 요약:</span> {content}
        {create.isError && (
          <div className="text-xs text-[var(--color-accent-pink)] mt-1">{(create.error as Error).message}</div>
        )}
      </div>
    </div>
  );
}
