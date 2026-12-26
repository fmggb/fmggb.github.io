// 쓰던 구글시트 "설정" 탭의 분류와 지출 방법
const group = (type, category, subs) => subs.map((name) => ({ type, category, name }));

export const DEFAULT_CATEGORIES = [
  ...group('income', '수입', ['월급', '상여금', '부수입', '반환']),
  ...group('saving', '저축', ['적금', '예금', '투자통장', '대출상환', '주택청약']),
  ...group('expense', '고정지출', ['주거비', '보험료', '통신요금', '대출이자', '구독/디지털', '기타']),
  ...group('expense', '식비', ['마트', '편의점', '외식', '디저트']),
  ...group('expense', '용돈', ['본인용돈', '배우자용돈']),
  ...group('expense', '생활용품', ['생필품/소모품', '기타']),
  ...group('expense', '의복/미용', ['의류', '뷰티', '헤어']),
  ...group('expense', '육아비', ['분유', '기저귀', '의류', '소모품', '기타']),
  ...group('expense', '건강', ['병원/약국', '영양제', '운동비']),
  ...group('expense', '경조사', ['가족', '지인']),
  ...group('expense', '교통비', ['주유', '톨비', '주차', '대중교통', '택시', '기타']),
  ...group('expense', '문화/여행', ['여행', '문화']),
  ...group('expense', '기부', ['헌금']),
];

// 이용 시작일과 결제일은 "카드 관리" 탭 기준
export const DEFAULT_METHODS = [
  { name: '현대신용', credit: true, start_day: 4, pay_day: 15 },
  { name: '롯데신용', credit: true, start_day: 2, pay_day: 15 },
  { name: 'BC카드', credit: true, start_day: 3, pay_day: 15 },
  { name: '우리신용', credit: true, start_day: 2, pay_day: 15 },
  ...['체크카드', '현금'].map((name) => ({ name, credit: false, start_day: 1, pay_day: 1 })),
  // 매달 30만 원까지 충전하고 10%를 더 받는다
  { name: '지역화폐', credit: false, start_day: 1, pay_day: 1, charge_limit: 300000, charge_bonus: 10 },
];
