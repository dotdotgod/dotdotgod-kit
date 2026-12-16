// One target per topic, with paired English/Korean direct and paraphrased queries.
// IDs are intentionally language-neutral: retrieval indexes the path as well as the text.
const topics = [
  ['en', 'Card charge retries\nRetry a failed card charge with exponential backoff. Reuse the original idempotency key to prevent duplicate charges.',
    'failed card charge exponential backoff', '카드 결제 실패 지수 백오프',
    'How can we try billing again without taking the customer’s money twice?', '고객 돈이 두 번 빠져나가지 않게 다시 청구하려면?'],
  ['en', 'Replica promotion\nDuring a primary database outage, fence the old writer before promoting the standby. Check replication lag before redirecting traffic.',
    'primary database outage replica promotion', '주 데이터베이스 장애 복제본 승격',
    'When the main datastore dies, how does its backup take over without split brain?', '메인 저장소가 죽으면 예비 서버가 어떻게 쓰기 권한을 넘겨받나요?'],
  ['en', 'Gradual rollout\nSend one percent of production traffic to the canary version. Pause the rollout if the error rate rises above the control.',
    'canary version gradual rollout', '카나리 버전 점진적 배포',
    'How do we expose only a tiny share of users to new code and stop if it behaves worse?', '새 코드를 일부 사용자에게만 먼저 적용하고 문제가 늘면 멈추려면?'],
  ['en', 'Webhook signature verification\nCompute the HMAC over the raw request body and timestamp. Reject stale deliveries and compare signatures in constant time.',
    'webhook signature verification HMAC', '웹훅 서명 검증 HMAC',
    'How do we know an incoming callback is genuine and not a replay?', '외부에서 온 알림이 위조됐거나 이전 요청을 재전송한 것이 아닌지 어떻게 확인하나요?'],
  ['en', 'Dead-letter queue reprocessing\nInspect the failure reason, correct the underlying issue, then redrive failed jobs from the dead-letter queue in bounded batches.',
    'dead-letter queue redrive failed jobs', '실패 작업 데드레터 큐 재처리',
    'What do we do with messages that used up all their attempts once the bug is fixed?', '오류를 고친 후 처리 기회를 모두 소진한 메시지를 어떻게 다시 넣나요?'],
  ['en', 'Object version recovery\nRestore an overwritten object by copying its prior version to the current key. Keep the newer version for audit.',
    'restore overwritten object prior version', '덮어쓴 객체 이전 버전 복구',
    'Someone replaced the wrong file in the bucket. How do we get yesterday’s copy back?', '버킷에서 잘못 바꾼 파일을 어제 상태로 되돌리려면?'],
  ['ko', '개인정보 삭제\n회원 탈퇴 후 고객 개인정보를 지운다. 삭제 요청은 분석 저장소와 검색 색인에도 전파한다. 결제 영수증은 법정 기간 동안 보존한다.',
    'personal data deletion after account closure', '회원 탈퇴 개인정보 삭제',
    'How do we make a former subscriber disappear from our downstream copies?', '서비스를 떠난 사람의 기록을 여러 시스템에서 없애려면?'],
  ['ko', '접근 토큰 갱신\n접근 토큰이 만료되면 갱신 토큰으로 새 토큰을 발급한다. 사용한 갱신 토큰은 폐기해 재사용을 막는다.',
    'expired access token refresh rotation', '만료 접근 토큰 갱신 재사용 방지',
    'How do users stay signed in after their short-lived credential runs out without reusing the old renewal credential?', '짧은 인증 수명이 끝나도 사용자가 로그인 상태를 유지하고 이전 갱신 자격을 다시 쓰지 않게 하려면?'],
  ['ko', '월말 정산 대사\n월말에 결제 대행사 입금 명세와 내부 장부를 대사한다. 차액이 발견되면 거래 식별자로 원인을 찾아 재무팀에 전달한다.',
    'month-end settlement reconciliation ledger', '월말 결제 정산 대사 장부',
    'Where do we investigate why the amount deposited differs from what our books say?', '실제로 들어온 돈이 우리 회계 기록과 다를 때 어디서 원인을 찾나요?'],
  ['ko', '추적 표본 추출\n정상 요청은 낮은 비율로 표본 추출한다. 오류나 지연이 큰 요청은 분산 추적 데이터를 모두 보존한다.',
    'distributed trace sampling slow requests', '분산 추적 표본 추출 지연 요청',
    'How can we fit request journeys into our observability budget without losing the unusual slow ones?', '평소 요청 기록은 줄이면서 유난히 느린 사례를 놓치지 않으려면?'],
  ['ko', '백업 복원 훈련\n분기마다 보관된 백업을 스테이징 환경에 복원한다. 복원된 데이터로 무결성을 검증하고 복구 소요 시간을 기록한다.',
    'quarterly backup restore drill staging', '분기 백업 스테이징 복원 훈련',
    'How do we practice recovering from total data loss without touching the live system?', '운영 환경은 건드리지 않고 모든 데이터가 사라진 상황을 어떻게 연습하나요?'],
  ['ko', '예약 작업 중복 실행 방지\n스케줄러가 작업을 시작하기 전에 분산 잠금을 획득한다. 잠금에는 만료 시간을 두어 실행 프로세스가 종료돼도 다음 실행이 진행된다.',
    'scheduled jobs distributed lock expiry', '예약 작업 분산 잠금 만료 중복 실행',
    'How can only one scheduler instance run at once without a dead worker blocking the next run forever?', '예약된 처리를 한 서버만 맡되 서버가 갑자기 죽어도 다음 처리가 막히지 않게 하려면?'],
];

const decoys = [
  'Invoice reconciliation\nA daily job compares invoice numbers against card charges. Refer duplicate invoices to Finance before retrying collection.',
  'Webhook delivery retries\nRetry failed notifications with exponential backoff. An event identifier helps customers deduplicate callbacks.',
  'Read replica routing\nWhen replication lag rises, redirect reads to the primary database. Never change writer ownership.',
  'Feature flag cleanup\nRemove expired flags after a rollout. Track the control cohort until old clients have upgraded.',
  'Queue depth alarms\nCompare the number of waiting messages with the recent delivery rate. Page the queue owner if both indicators worsen.',
  'Object retention\nExpire old object versions after the retention window. Copies tagged for audit must not be removed.',
  'Session expiration\nClear browser state at logout. If the application session has expired, redirect the user to the sign-in form.',
  'Trace propagation\nForward trace identifiers across service calls. Missing context starts a new trace rather than dropping the request.',
  'Backup schedules\nExport a weekly database snapshot to separate storage, verify its checksum and record the retention date.',
  '계정 복구\n회원이 계정에 접속하지 못하면 가입 이메일로 확인 링크를 보낸다. 휴면 계정도 복구할 수 있다.',
  '결제 영수증 보존\n개인정보가 포함된 결제 영수증은 정산 감사에 사용한다. 운영 로그 삭제 일정과는 별개로 관리한다.',
  '환불 승인\n결제 취소를 재시도하기 전에 카드사 상태를 조회한다. 승인된 환불을 두 번 요청하지 않는다.',
  '검색 색인 갱신\n분석 저장소의 상품 데이터를 다시 읽어 검색 색인을 갱신한다. 품절 상품은 결과에서 제외한다.',
  '장애 알림\n주 데이터베이스 장애가 감지되면 당직자에게 알린다. 대응 상황과 복제본 상태를 공지 채널에 기록한다.',
  '배포 되돌리기\n신규 버전 배포 후 치명적 오류가 발생하면 이전 버전으로 되돌린다. 변경된 데이터 형식을 확인한다.',
  '알림 서명 키 교체\n웹훅 공급자의 새 서명 키를 등록한다. 전환 기간 동안 이전 키와 새 키를 함께 허용한다.',
  '작업 실행 이력\n예약 작업의 시작 시각과 완료 상태를 기록한다. 오래된 이력은 매달 삭제한다.',
  '정산 송금 주기\n결제 대행사는 주말 거래 대금을 다음 영업일에 송금한다. 공휴일에는 입금일을 별도로 공지한다.',
];

const pathFor = (i) => `docs/NOTE_${String(i + 1).padStart(2, '0')}.md`;
export const docs = Object.fromEntries([...topics.map(([, text]) => text), ...decoys].map((text, i) => [pathFor(i), text]));
export const cohorts = ['en-direct', 'ko-direct', 'en-paraphrase', 'ko-paraphrase'];
export const cases = topics.flatMap(([targetLanguage, , ...queries], i) => queries.map((query, j) => ({
  expected: pathFor(i), targetLanguage, cohort: cohorts[j], queryLanguage: j % 2 === 0 ? 'en' : 'ko', query,
})));
