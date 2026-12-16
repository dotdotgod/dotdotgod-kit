// New topics and near misses, frozen before comparing the encoders.
const topics = [
  ['en', 'Offline editing conflicts\nWhen a draft changes on two disconnected devices, show both revisions and ask the writer to merge.',
    'offline draft merge', '오프라인 초안 충돌 병합', 'Which copy wins if I edit on my phone and laptop without internet?', '연결이 끊긴 동안 두 기기에서 고친 글 중 뭘 남기나요?'],
  ['en', 'Caption synchronization\nCorrect subtitle drift by shifting every cue by the same playback offset.',
    'subtitle timing offset', '자막 시간 보정', 'The dialogue appears before the actor speaks', '배우 목소리보다 글자가 먼저 나와요'],
  ['en', 'Calendar time zones\nStore the meeting in the organizer’s region so daylight saving changes preserve local start times.',
    'calendar daylight saving time', '캘린더 일광 절약 시간제', 'Will the weekly call move when the clocks go back?', '서머타임이 끝나면 정기 회의가 한 시간 밀리나요?'],
  ['en', 'Accessible charts\nExpose the values behind each plot as a table for screen readers.',
    'chart screen reader table', '그래프 화면 낭독기 표', 'How can blind visitors understand the plotted amounts?', '시각장애인이 차트 수치를 소리로 확인하려면?'],
  ['en', 'Image orientation\nRotate photos according to camera metadata before creating thumbnails.',
    'thumbnail image rotation', '사진 미리보기 회전', 'Why do my portrait shots appear sideways in the gallery?', '세로로 찍었는데 목록에서는 누워 보여요'],
  ['en', 'Spreadsheet number formatting\nImport postal codes as strings to keep any leading zeros.',
    'postal code leading zeros', '우편번호 앞자리 0 보존', 'Address numbers get shorter when opening the sheet', '엑셀로 주소록을 열면 다섯 자리가 네 자리가 돼요'],
  ['ko', '도서 대출 연장\n다른 이용자의 예약이 없는 책은 반납 예정일을 한 번 미룰 수 있다.',
    'library loan renewal', '도서 대출 연장', 'Can I keep a borrowed book a little longer?', '빌린 책을 늦게 돌려줘도 되나요?'],
  ['ko', '운송장 분할 발급\n하나의 주문을 여러 상자로 보내면 포장 단위별로 택배 추적 번호를 부여한다.',
    'tracking numbers for multiple parcels', '묶음 주문 운송장 분할', 'Why does one purchase have two delivery links?', '한 번 샀는데 배송 조회가 두 개로 떠요'],
  ['ko', '회의실 자동 해제\n시작 후 십 분 동안 입실 확인이 없으면 공간을 다시 예약할 수 있게 한다.',
    'meeting room no-show release', '회의실 자동 해제', 'When can I use a reserved space if nobody turns up?', '아무도 안 오면 잡아 놓은 방은 언제 비나요?'],
  ['ko', '인쇄 양면 넘김\n책처럼 읽는 세로 문서는 긴 모서리를 기준으로 뒤집어 출력한다.',
    'duplex printing long edge', '양면 인쇄 긴 모서리', 'How do I stop every other page coming out upside down?', '짝수 쪽만 거꾸로 나오는 이유는?'],
  ['ko', '버스 환승 할인\n하차할 때 카드를 찍으면 삼십 분 이내에 다른 노선으로 갈아탈 때 요금을 감면한다.',
    'bus transfer fare discount', '버스 환승 할인', 'Do I have to tap out to pay less on my next ride?', '다음 차를 싸게 타려면 내릴 때도 찍어야 하나요?'],
  ['ko', '반려동물 동반 숙박\n강아지와 함께 투숙하려면 전용 객실을 선택하고 청소비를 추가로 결제한다.',
    'pet friendly hotel cleaning fee', '반려동물 동반 숙박 청소비', 'Is there an extra cost to bring my dog overnight?', '우리 집 강아지랑 같이 자면 돈이 더 드나요?'],
];
const decoys = [
  'Draft autosave\nSave unfinished posts every minute.', 'Caption translation\nChoose the preferred language for subtitles.',
  'Calendar sharing\nInvite other users to view upcoming appointments.', 'Chart colors\nSelect contrasting colors for lines.',
  'Photo storage\nCompress large images before upload.', 'Address labels\nSort recipients by postal region.',
  '도서 검색\n저자나 출판사 이름으로 자료를 찾는다.', '배송지 변경\n출고 전에 주소를 수정한다.',
  '회의실 장비\n화상회의용 카메라를 대여한다.', '인쇄 용지\n문서 크기에 맞는 급지함을 선택한다.',
  '버스 도착 안내\n정류장에서 다음 차량의 위치를 표시한다.', '객실 정비\n침구 교체는 프런트에 요청한다.',
];
const pathFor = (i) => `docs/BLIND_${String(i + 1).padStart(2, '0')}.md`;
export const docs = Object.fromEntries([...topics.map(([, text]) => text), ...decoys].map((text, i) => [pathFor(i), text]));
export const cohorts = ['en-direct', 'ko-direct', 'en-paraphrase', 'ko-paraphrase'];
export const cases = topics.flatMap(([targetLanguage, , ...queries], i) => queries.map((query, j) => ({
  expected: pathFor(i), targetLanguage, cohort: cohorts[j], queryLanguage: j % 2 === 0 ? 'en' : 'ko', query,
})));
