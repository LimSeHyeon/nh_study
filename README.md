# 범농협 교육과정 문제 풀이

교육생이 객관식·OX·단답형 문제를 단원별로 풀고, 모의고사를 보고, 틀린 문제를 다시 푸는 정적 웹앱입니다.
로그인과 서버가 없고, 학습 기록은 각자의 브라우저(localStorage)에만 저장됩니다.

## 로컬에서 실행

`fetch`로 문제 파일을 읽기 때문에 `index.html`을 더블클릭해서(file://) 열면 동작하지 않습니다. 간단한 정적 서버로 실행하세요.

프로젝트 폴더에서 Python으로 실행:

```bash
python3 -m http.server 8000
```

브라우저에서 http://localhost:8000 을 엽니다.

Node.js가 있다면 이 방법도 됩니다 (터미널에 표시되는 주소로 접속):

```bash
npx serve .
```

같은 Wi-Fi의 휴대폰에서 확인하려면 `http://<PC의 IP 주소>:8000` 으로 접속합니다.

## 문제 추가·수정

1. `data/unit-NN.json`에 문제를 추가하거나 고칩니다. 새 단원이면 `data/units.json`에도 등록합니다.
2. ID 규칙 등 운영 규칙은 [CLAUDE.md](CLAUDE.md)의 "운영 규칙"을 따릅니다.
3. 검증을 실행해 오류가 0건인지 확인합니다.

```bash
node scripts/validate-data.js
```

## 배포 (Vercel)

빌드 과정이 없는 정적 사이트입니다. Vercel에서 프로젝트를 가져올 때 Framework Preset은 "Other", Build Command는 비워 두고, Output Directory는 루트로 둡니다.
`scripts/`와 문서 파일은 `.vercelignore`로 배포에서 제외됩니다.

## 학습 기록

- 기록은 브라우저마다 따로 저장됩니다. 기기를 바꾸기 전에 "기록 관리 → 기록 내보내기"로 JSON 파일을 받아 두고, 새 기기에서 "가져오기"로 복원하세요.
- 문제를 추가해도 기존 기록은 그대로 유지됩니다.
