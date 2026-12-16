const topics = [
  ['PAYMENT_RETRIES', 'Payment retries\nRetry a failed card charge with exponential backoff. Reuse the original idempotency key to prevent duplicate charges.',
    'payment retries exponential backoff', '결제 재시도 지수 백오프',
    'How can we try billing again without taking the customer’s money twice?', '카드 승인이 거절됐을 때 고객 돈이 두 번 빠져나가지 않으려면?'],
  ['REPLICA_PROMOTION', 'Replica promotion\nDuring a primary database outage, fence the old writer before promoting the standby. Check replication lag before redirecting traffic.',
    'primary database outage replica promotion', '주 데이터베이스 장애 복제본 승격',
    'When the main datastore dies, how does its backup take over without split brain?', '메인 저장소가 죽으면 예비 서버가 어떻게 쓰기 권한을 넘겨받나요?'],
  ['PRIVACY_ERASURE', '개인정보 삭제\n회원 탈퇴 후 고객 개인정보를 지운다. 삭제 요청은 분석 저장소와 검색 색인에도 전파한다. 결제 영수증은 법정 기간 동안 보존한다.',
    'personal data deletion after account closure', '회원 탈퇴 개인정보 삭제',
    'How do we make a former subscriber disappear from our downstream copies?', '서비스를 떠난 사람의 기록을 여러 시스템에서 없애려면?'],
];
export const docs = Object.fromEntries([
  ...topics.map(([id, text]) => [id, text]),
  ['INVOICE_RECONCILIATION', 'Invoice reconciliation\nA daily job compares payment charges against settled invoices. Send duplicate invoice numbers to Finance; do not retry the job during a ledger outage.'],
  ['WEBHOOK_DELIVERY', 'Webhook delivery retries\nRetry failed notifications with exponential backoff. An event id lets customers deduplicate callbacks after reconnecting.'],
  ['READ_REPLICAS', 'Read replica routing\nRead-heavy dashboards use standby replicas. When replication lag is high, redirect reads to the primary database; never change writer ownership.'],
  ['DATABASE_RESTORE', 'Database restore drills\nRecover an archived database backup into staging every quarter. Replaying production traffic against the restored data is prohibited.'],
  ['ACCOUNT_RECOVERY', '계정 복구\n회원이 계정에 접속하지 못하면 가입 이메일로 확인 링크를 보낸다. 휴면 계정은 탈퇴 처리 없이 복구할 수 있다.'],
  ['RECEIPT_RETENTION', '결제 영수증 보존\n개인정보가 포함된 결제 영수증은 정산 감사에 사용한다. 운영 로그 삭제 일정과는 별개로 관리한다.'],
  ['REFUND_APPROVAL', '환불 승인\n결제 취소를 재시도하기 전에 카드사 상태를 조회한다. 승인된 환불을 두 번 요청하지 않는다.'],
  ['INDEX_REFRESH', '검색 색인 갱신\n분석 저장소의 상품 데이터를 다시 읽어 검색 색인을 갱신한다. 품절 상품은 결과에서 제외한다.'],
  ['ALERT_ESCALATION', '장애 알림\n주 데이터베이스 장애가 감지되면 당직자에게 알린다. 대응 상황과 복제본 상태를 공지 채널에 기록한다.'],
].map(([id, text]) => [`docs/${id}.md`, text]));
export const cohorts = ['en', 'ko', 'paraphrase-en', 'paraphrase-ko'];
export const cases = topics.flatMap(([id, , ...queries]) => queries.map((query, i) => ({
  expected: `docs/${id}.md`, cohort: cohorts[i], query,
})));
