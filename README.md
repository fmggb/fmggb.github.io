# 우리집 가계부

PC와 휴대폰에서 함께 쓰는 가계부 웹앱입니다.

## 내 PC에서 열어 보기

```powershell
node serve.js
```

브라우저에서 http://localhost:5173 을 엽니다. 이 상태에서는 기록이 **이 브라우저에만** 저장됩니다.

## 가족 연동 켜기 (Supabase)

1. https://supabase.com 에 직접 가입하고 새 프로젝트를 만듭니다. 지역은 Seoul을 권합니다.
2. 왼쪽 메뉴 **SQL Editor**에 `supabase/schema.sql` 전체를 붙여넣고 **Run**을 누릅니다.
3. **Project Settings > API**(또는 API Keys)에서 Project URL과 anon(publishable) 키를 복사합니다.
4. `config.js`의 두 값에 붙여넣습니다. `service_role`(secret) 키는 절대 넣지 않습니다.
5. 앱을 새로 열고 가입한 뒤 "새 가계부 만들기"를 누릅니다.
6. 가족은 가입한 뒤 "관리" 화면의 초대 코드를 입력합니다.

연동을 켜기 전에 이 기기에 입력한 기록은 자동으로 옮겨지지 않습니다.

## 휴대폰에서 쓰기

`localhost`는 내 PC에서만 열립니다. 휴대폰에서 쓰려면 인터넷에 배포해야 합니다 (별도 작업).
배포 주소를 Supabase의 **Authentication > URL Configuration**에 Site URL로 등록해야 가입 확인 메일의 링크가 맞게 열립니다.

## 검사

```powershell
node --test tests/logic.test.mjs
```

## 아직 없는 것

- 유이자 할부 (무이자 할부만 지원)
- 예비비, 통장관리, 이달의 이벤트 (구글시트에는 있는 항목)
- 대출 잔액 자동 차감 (자산·대출 잔액은 달마다 직접 적습니다)
- 결제일이 주말일 때 다음 영업일로 옮기기
- 기존 기록을 연동 계정으로 옮기기
- 인터넷 없이 쓰기
