# CLAW-292 에이전트 연동 QA

검증 기준은 오버레이 **v0.2.18**, CLI **v0.2.16**, 기본 애드워드 테마다. macOS 15.7.9 ARM64와 Node.js 24.13.0에서 확인했다. 초기 활동 비교에는 v0.2.16 배포 CLI를 사용했고 후속 실측에는 그와 별도로 격리한 Electron 41.10.2 시험 창을 사용했다. 시험 창에는 제품 렌더러와 기본 테마를 올렸다. 배포 앱의 전체 창·HUD와 Windows 실기는 미검증이다. [CLAW-292](https://whatsuphouse.atlassian.net/browse/CLAW-292) · [오버레이 v0.2.18](https://github.com/TJ-media/clawad-overlay/releases/tag/v0.2.18)

## 관찰 결과

- **Antigravity CLI 1.5.30 인증 확인**. 기존 홈의 `agy login --status`는 종료 코드 0, 격리 홈은 1이었다. 해당 프로필의 프로젝트 훅 시험은 인증 단계에서 종료되어 수신 0건이었다. 후속 시험에서는 agy의 Gemini 제공자 설정으로 로컬 모의 모델을 지정해 실제 훅 수신과 렌더링을 확인했다. [격리 조건과 재시험](#antigravity-인증-격리-재시험)
- **Antigravity 훅과 애드워드 상태 처리 모의**. 빈 프로필에서는 설치가 보류됐다. 격리된 설정을 준비한 뒤 명령 훅 4개를 등록했고 재등록에서는 같은 4개를 건너뛰었다. 별도 훅 그룹과 기존 상태줄을 보존했다. 끄기에서는 이벤트 수신을 무시하고 해당 세션을 정리했으며 설정 바이트를 비교했다. 다시 켜면 새 요청을 수신했다. 제거 시 관리 그룹 1개를 제거하고 기존 그룹·상태줄을 확인했다. 제거 직전 백업을 검사했고, 마지막에 테스트 설정을 백업과 바이트 단위로 일치시켰다.
- **초기 설치 제약**. 첫 Gemini CLI 임시 설치는 `ENOSPC`로 실패했다. 여유 공간 확보 후 공식 npm 배포본 0.73.0과 Electron 41.10.2를 정상 설치했다. 이번 재실행에서도 같은 0.73.0 바이너리로 수명주기 이벤트와 Chromium 프레임을 다시 확인했다. 호스트 기존 `agent`의 배너는 Grok 1.0.112로 표시됐고, 공식 Cursor 보관 파일에서 분리해 실행한 `cursor-agent`와 `agent`는 모두 2026.12.10-bbb5732였다.
- **Claude Code 2.1.346·Codex CLI 0.177.4 실기**. 격리 설정으로 각 한 번 합성 요청을 시도했다. 둘 다 인증이 필요해 요청을 완료하지 못했다. 훅과 비교군 활동의 판정 근거는 아래 모의 시험에 있다.
- **동시성·광고 분리 모의**. 실제 훅 스크립트 두 종류에서 세 개의 합성 세션을 로컬로 송신했다. 두 종류가 같은 합성 ID를 써도 별개 세션이었고 Gemini 종료로 해당 세션만 제거됐다. 선택 훅 실행 중 격리 광고 데이터 디렉터리가 비어 있었다. 별도 격리 디렉터리에서 CLI 활동 시작을 두 번 순차 호출한 뒤 하나를 종료해도 활성 상태가 유지됐으며, 둘 다 종료하면 strict 활동이 즉시 비활성으로 돌아왔다. 배포 CLI의 로컬 활동 훅만 호출했다.
- **Windows 대체 근거**. 접근 가능한 Windows 실행 환경과 PowerShell을 발견하지 못했다. 이번 재확인에서도 Wine, Parallels, UTM, VMware, `pwsh`가 없었다. 로컬 `ssh`는 있으나 Windows 대상에는 접속하지 않았다. macOS에서 Windows 대상 명령 생성 및 제거 스크립트 배선 테스트를 실행했다. Windows 쉘 실행이 필요한 테스트는 건너뛰었다. 제품의 Windows 지원 여부와 이번에 실기로 확인한 범위는 아래 행별로 구분한다.

### macOS 실제 프로세스와 로컬 모의 모델

공식 바이너리나 패키지는 전용 임시 폴더에 풀어 실행했다. 에이전트 프로세스와 자식 훅의 연결을 시험 수신기·모델의 두 루프백 포트에 한정했다. 합성 모델 서버는 고정 응답을 보내고 요청 본문을 보관하지 않았다. 에이전트가 공급자의 문서화된 사용자 지정 모델 경로를 사용했으므로 모델 응답은 모의이지만 CLI 수명주기, 훅·플러그인의 발신, 상태 처리와 아래의 프레임 관찰은 실측이다. 광고 데이터는 각 실행 뒤 비어 있었고 수거기를 실행하지 않았다. [Gemini CLI 제공자 설정](https://geminicli.com/docs/reference/configuration/) · [Antigravity CLI 인증과 제공자](https://antigravity.google/docs/install/) · [Copilot CLI 로컬 제공자](https://docs.github.com/en/copilot/concepts/copilot-surfaces/copilot-cli)

| 실제 프로세스 | 수신한 이벤트와 애드워드 상태 | 화면 관찰 |
| --- | --- | --- |
| Antigravity 1.5.30 | `UserPromptSubmit` 생각 → `AfterAgent` 대기 → `Stop` 완료 요청. 완료 후 세션은 대기 | Chromium에서 생각·대기·완료 프레임 확인 |
| Gemini CLI 0.73.0 | `SessionStart` 대기 → 제출 생각 → 도구 전후 작업 → `AfterAgent` 대기 → `SessionEnd` 제거. 모의 모델이 테스트 폴더 안의 읽기 전용 파일 검색을 선택했고, 실제 CLI가 실행했다. 재실행의 도구 없는 요청에서는 `PreCompress`가 세션을 생각에 둔 채 전역 대기로 전달됐다 | 대기·생각·작업·대기 프레임 확인. 재실행에서도 대기·생각 프레임 확인 |
| Copilot CLI 1.0.125 | `sessionStart` 대기 → `userPromptSubmitted` 생각 → `agentStop` 완료 요청 → `sessionEnd` 수신 | 생각·완료 프레임 확인 |
| Qwen Code 0.30.0 | `SessionStart`, `UserPromptSubmit`, `Stop` 수신. 세션은 작업 제출 후 대기로 돌아감 | 생각·완료 프레임 확인 |
| MiMo Code 0.1.18 | 플러그인의 `SessionStart`, `UserPromptSubmit`, `Stop` 수신. 사용자 지정 모델 호출은 성공 | 대기·생각·완료 프레임 확인 |
| Pi 1.10.0 | 대화형 PTY에서 확장으로 `SessionStart`, `UserPromptSubmit`, `Stop`, `SessionEnd` 수신. 종료 때 세션 제거. 격리망에서 fd·ripgrep 다운로드는 실패했으나 모의 모델 응답은 완료 | 생각·주목·대기 프레임 확인 |
| Kimi Code 2.9.1 | `SessionStart`, `UserPromptSubmit`, `Stop` 수신. 이번 요청에는 권한을 요구하는 도구가 없었음 | 대기·생각·완료 프레임 확인 |
| Claude Code 2.1.346 | `SessionStart`, `UserPromptSubmit`, `SessionEnd` 수신. 모델 1회 응답, `Stop` 수신은 관찰 안 됨 | 생각·대기 프레임 확인 |
| CodeBuddy 2.191.1 | 계정 로그인 전에 `SessionStart` 대기, `UserPromptSubmit` 생각, `Stop` 수신. 모델 호출은 0. 로그인 안내로 종료 | 생각 프레임 확인 |
| Codex CLI 0.177.4 | 격리 프로필에 명령별 `trusted_hash`를 기록한 뒤 `SessionStart`, `UserPromptSubmit`, `Stop` 수신. 응답은 모의 Responses API | 생각·대기 프레임 확인 |

프레임 확인은 숨겨진 테스트 창으로 제품의 `index.html`, `preload.js`, 기본 테마를 로드하고 실제 IPC를 보낸 뒤 실행했다. 해당 SVG가 활성 렌더 요소에 로드된 상태에서 Chromium 프레임을 캡처할 수 있는지 확인했다. OS의 배포 앱 창 배치, 실제 사용자 HUD, 승인 버튼 동작은 미검증이다. [재현 스크립트](claw-292-local-model-smoke.cjs)

### Antigravity·Gemini 수신 증빙

v0.2.18의 실제 명령 훅 → 격리 루프백 수신기 → 제품의 `server-route-state.js`·`state.js` 경로를 사용했다. 수신기와 렌더러 콜백은 테스트용이다. 각 행의 세션 상태는 수신 직후이며, 최종 화면 표현·자동 전이 시각은 미검증이다.

| 입력 | 수신 이벤트 / 요청한 상태 | 처리 결과 |
| --- | --- | --- |
| Antigravity `PreInvocation` | `UserPromptSubmit` / 생각 | 생각 상태, 렌더러 콜백에서 생각 확인 |
| Antigravity `PostToolUse` | `PostToolUse` / 작업 | 세션 작업 |
| Antigravity `Stop` 진행 중 플래그 | `PostToolUse` / 작업 | 세션 작업 유지 |
| Antigravity `PostInvocation` | `AfterAgent` / 대기 | 세션 대기 |
| Antigravity 정상 `Stop` | `Stop` / 완료 | 해당 세션 대기, 이번 동시 시나리오에서 완료 화면 미확인 |
| Antigravity 도구 오류·오류 종료 | `PostToolUseFailure`·`StopFailure` / 오류 | 해당 세션 대기, 오류 화면 미확인 |
| Gemini `SessionStart`·`BeforeAgent` | `SessionStart` / 대기, `UserPromptSubmit` / 생각 | 세션 대기 → 생각 |
| Gemini `AfterAgent`·`SessionEnd` | `AfterAgent` / 대기, `SessionEnd` / 종료 | 대기로 복귀 후 Gemini 세션만 제거 |
| Antigravity 꺼짐 → 켜짐 | 꺼진 중의 `PreInvocation` → 켠 뒤 재전송 | 꺼진 중 무시, 켠 뒤 생각 세션 생성 |

## 40개 조합 호환성 표

**배포 실기 판정**은 에이전트 공식 서비스와 배포 오버레이 창의 전체 연결을 기준으로 한다. 이 기준을 통과하거나 제품 실패로 확정한 조합은 아직 없다. **로컬 실측**은 실제 에이전트·훅과 모의 모델로 수신까지 관찰한 결과이며, **모의 주입**은 에이전트 없이 훅에 합성 이벤트를 주입한 결과다. **정적**은 배포 태그 기준 예상이다. 설정 위치, 예상 이벤트, 알림과 승인은 [연결 안내용 기능 목록](#연결-안내용-기능-목록)에서 같은 제품 이름으로 찾을 수 있다. [광고 활동](#광고-활동-신호-후보)은 두 비교군을 제외하면 현 버전의 생산 경로에서 미지원이다.

| 에이전트 | OS | 확인한 에이전트 버전 / 실기 판정·재시험 조건 | 실제 관찰·증빙 | 설정 보존·해제 |
| --- | --- | --- | --- | --- |
| Antigravity CLI | macOS | 1.5.30 / 로컬 실측 통과. 공식 계정과 배포 창 재시험 필요 | 기존 인증 경로는 격리 제약. 로컬 모의 모델에서 제출·대기·완료 프레임 확인 | 훅 4개 등록·재등록, 그룹 1개 제거. 설정 복구 확인 |
| Antigravity CLI | Windows | 미측정 / 미검증. Windows와 격리 계정 필요 | Windows 명령 생성 모의 | Windows 실기 미검증 |
| Gemini CLI | macOS | 0.73.0 / 로컬 실측 통과. 공식 모델과 배포 창 재시험 필요 | 공식 npm 설치. 실제 도구 훅과 완료→대기, 종료, Chromium 프레임 확인 | 훅 8개 등록·재등록·제거, 기존 훅과 바이트 복구 확인 |
| Gemini CLI | Windows | 미측정 / 미검증. Windows와 Gemini CLI 필요 | Windows 명령 생성 모의, 완료→대기는 macOS 모의 근거 | Windows 실기 미검증 |
| Cursor Agent | macOS | 2026.12.10-bbb5732 / 공식 서비스 인증 필요 | 공식 보관 파일의 두 실행 이름 확인. 루프백 `CURSOR_API_ENDPOINT`와 픽스처 키는 세션 전에 거절됐고 수신 0. 오류 종료의 상태 매핑은 정적 | 훅 11개 등록·재등록·제거와 복구 확인 |
| Cursor Agent | Windows | 미측정 / 미검증. Windows와 Cursor CLI 필요 | Windows 명령 생성 모의, 오류 종료는 정적 | Windows 실기 미검증 |
| GitHub Copilot CLI | macOS | 1.0.125 / 로컬 실측 통과. 공식 서비스와 승인 재시험 필요 | 공식 ARM64 실행 파일. 오프라인 제공자로 실제 시작·제출·완료·종료 및 Chromium 프레임 확인 | 훅 11개 등록·재등록·제거와 복구 확인 |
| GitHub Copilot CLI | Windows | 미측정 / 미검증. Windows와 Copilot CLI 필요 | Windows 명령 형식 모의 | Windows 실기 미검증 |
| OpenCode | macOS | 2.5.1 및 1.19.6 / 송신 미검증 | 2.5.1은 모의 모델 응답까지 완료. 제품 플러그인은 로드 직후 기본 내보내기가 객체가 아니라는 스키마 오류로 거부, 수신 0. 1.19.6은 40초 내 응답 없음 | 플러그인 등록·재등록·설정 복구. v2는 `id`와 `effect` 또는 `setup`이 있는 객체 정의를 요구 |
| OpenCode | Windows | 미측정 / 미검증. Windows와 OpenCode 필요 | 공용 플러그인 모의 | Windows 실기 미검증 |
| CodeBuddy | macOS | 2.191.1 / 훅 실측 일부 통과. 계정 로그인 필요 | 로그인 안내로 모델 호출 전에 종료. 그 전에 `SessionStart`·`UserPromptSubmit`·`Stop`과 생각 프레임 확인 | CodeBuddy 설정에 훅 9개 등록·재등록·제거와 복구 확인 |
| CodeBuddy | Windows | 미측정 / 미검증. Windows와 CodeBuddy 필요 | 설치기 모의 | Windows 실기 미검증 |
| WorkBuddy | macOS | 5.7.7 / 번들 확인. 전용 계정과 데스크톱 실행 필요 | 공식 ARM64 DMG를 읽기 전용으로 마운트해 실행 파일과 번들 버전 확인. 프로세스는 미실행 | 레거시·신규 경로의 설치기 모의. DMG 마운트 해제 확인 |
| WorkBuddy | Windows | 미측정 / 미검증. Windows와 WorkBuddy 필요 | 설치·훅 모의 | Windows 실기 미검증 |
| Kiro CLI | macOS | 3.10.2 / 테스트 계정의 로그인 필요 | 공식 배포 목록의 아카이브 체크섬 확인. 훅 있는 테스트 에이전트를 지정했지만 로그인에서 차단, 수신 0 | 등록·재등록·제거에서 테스트 프로필 복구 확인 |
| Kiro CLI | Windows | 미측정 / 미검증. Windows의 공식 지원 및 설치 가능 여부부터 확인 | 설정·명령 형식 정적·모의 | Windows 실기 미검증 |
| Kimi Code | macOS | 신형 2.9.1 / 로컬 실측 통과. 구형 1.52.0 / 송신 미검증 | 신형에서 시작·제출·완료 및 Chromium 프레임 확인. 구형 공식 PyPI 배포본은 지원 종료 안내 후 요청에 진입하지 않음 | 신형 16개·구형 13개 훅 등록·재등록·제거, 두 TOML 복구 확인 |
| Kimi Code | Windows | 미측정 / 미검증. Windows와 신형·구형 Kimi 필요 | 설정·지연 추론 모의 | Windows 실기 미검증 |
| Qwen Code | macOS | 0.30.0 / 로컬 실측 통과. 공식 모델·승인 재시험 필요 | 공식 npm 설치, 시작·제출·완료 및 Chromium 프레임 확인 | 훅 8개 등록·재등록·제거 및 복구 확인. CLI가 훅 외 설정도 기록함 |
| Qwen Code | Windows | 미측정 / 미검증. Windows와 Qwen Code 필요 | 설치·훅 모의 | Windows 실기 미검증 |
| CodeWhale | macOS | 0.10.5 / 송신 미검증 | 공식 macOS 바이너리에서 모의 모델 응답에 다시 성공. 절대 경로 Node로 훅을 등록해도 이름 있는 이벤트는 0. 렌더러 attention은 이벤트와 연결하지 않음 | 훅 7개 제거, 기존 TOML 값 보존. hooks 테이블 잔존, 백업으로 바이트 복구 |
| CodeWhale | Windows | 미측정 / 미검증. Windows와 CodeWhale 필요 | 설치·훅 모의 | Windows 실기 미검증 |
| Qoder CLI | macOS | 1.1.111 / 테스트 계정 로그인 필요 | 공식 npm 호환 배포본. 로그인에서 차단, 수신 0 | 훅 10개 등록·재등록·제거. 제거 뒤 훅 설정에 차이가 남아 백업으로 바이트 복구 |
| Qoder CLI | Windows | 미측정 / 미검증. Windows와 Qoder 및 실제 훅 쉘 필요 | Git Bash·cmd 명령 형태 모의 | Windows 실기 미검증 |
| Reasonix | macOS | 2.61.0 / 허용된 테스트 모델 설정 필요 | 공식 ARM64 배포본. 기본 제공자의 키 필수 조건 확인, 수신 0 | 훅 9개 등록·재등록·제거와 바이트 복구 확인 |
| Reasonix | Windows | 미측정 / 미검증. Windows와 Reasonix 필요 | Windows 설정 위치·명령 모의 | Windows 실기 미검증 |
| QoderWork | macOS | 0.9.18 / 번들 확인. 전용 계정과 데스크톱 실행 필요 | 공식 ARM64 DMG를 읽기 전용으로 마운트해 실행 파일과 번들 버전 확인. 프로세스는 미실행 | 설치·훅 모의. DMG 마운트 해제 확인 |
| QoderWork | Windows | 미측정 / 미검증. Windows와 QoderWork 필요 | 설치·훅 모의 | Windows 실기 미검증 |
| MiMo Code | macOS | 0.1.18 / 로컬 실측 통과. 공식 서비스와 승인 재시험 필요 | 공식 macOS ARM64 바이너리. 실제 플러그인의 시작·제출·완료 및 Chromium 프레임 확인 | 플러그인 등록·재등록·제거와 복구 확인 |
| MiMo Code | Windows | 미측정 / 미검증. Windows와 MiMo Code 필요 | 공용 플러그인 모의 | Windows 실기 미검증 |
| Pi | macOS | 1.10.0 / 대화형 로컬 실측 통과. 외부 모델과 배포 창 재시험 필요 | 공식 npm 패키지와 PTY. 시작·제출·완료·종료 수신, Chromium 생각·주목·대기 프레임 확인 | 호스트 확장 등록·재등록·제거와 테스트 설정 복구 확인 |
| Pi | Windows | 미측정 / 미검증. Windows와 Pi TUI 필요 | 확장 코어 모의 | Windows 실기 미검증 |
| OpenClaw | macOS | 2026.12.10 / 미검증 | 공식 npm과 임시 Node. 제품 플러그인 로드가 `Spawn broker readiness deadline exceeded`로 실패, 수신 0. 모델 호출 없음 | 플러그인 링크 등록·재등록·제거와 복구 확인 |
| OpenClaw | Windows | 미측정 / 미검증. Windows와 로컬 TUI 필요 | 플러그인 모의 | Windows 실기 미검증 |
| Hermes Agent | macOS | v1.0.3 소스 태그 / 실행 미검증 | Python 3.14 설치는 Pillow·browser-harness 충돌로 중단. 임시 Python 3.12 환경은 `hermes --version`에서 v1.0.3을 출력했으나 `ruamel`이 없어 도움말과 세션이 시작되지 않음 | Python 플러그인 설치기 모의, 실제 CLI 로드·제거 미검증 |
| Hermes Agent | Windows | 미측정 / 미검증. Windows의 공식 지원과 Python 플러그인 실행 조건부터 확인 | 플러그인 모의 | Windows 실기 미검증 |
| Claude Code | macOS | 2.1.346 / 로컬 실측 일부 통과. 공식 계정과 완료·권한 재시험 필요 | 로컬 모의 모델에서 시작·제출·종료, Chromium 프레임 확인. Stop 미관찰 | 훅 15개 등록·재등록·제거와 복구 확인. CLI 활동 비교는 기존 모의 근거 |
| Claude Code | Windows | 미측정 / 미검증. Windows와 Claude Code 필요 | 설치 및 해제 배선 검사, PowerShell 실행 미검증 | Windows 실기 미검증 |
| Codex CLI | macOS | 0.177.4 / 로컬 실측 일부 통과. 사용자 프로필의 `/hooks` 검토와 공식 계정은 재시험 | 격리 프로필에 설치기 훅과 시험용 기존 명령의 `trusted_hash`를 기록한 뒤 시작·제출·완료 수신과 Chromium 프레임 확인. 응답은 모의 Responses API. 사용자 홈 설정은 변경하지 않음 | 훅 6개 등록·재등록·제거와 복구 확인. CLI 활동 비교는 기존 모의 근거 |
| Codex CLI | Windows | 미측정 / 미검증. Windows와 Codex 및 훅 신뢰 필요 | PowerShell 명령 생성 및 라우팅 모의 | Windows 실기 미검증 |

## 연결 안내용 기능 목록

배포 태그의 **예상 기능**이다. 미검증 행을 실기 지원 목록에 추가할 근거로 삼지 않는다. 알림은 일반 알림 또는 수동 승인 안내를, 결정은 애드워드를 통한 허용·거절을 의미한다. 표에 없는 기능을 검증할 때는 발행 이벤트가 있는지 먼저 확인한다. [에이전트 레지스트리](../../apps/client-desktop/agents/registry.js) · [설정 내 연결 동작](../../apps/client-desktop/src/settings-actions-agents.js)

| 에이전트 | 연결 방식·조건 | 예상 상태·이벤트 | 알림·결정 |
| --- | --- | --- | --- |
| Antigravity CLI | 오버레이 설치기는 `.gemini/config/hooks.json` 명령 훅과 별도 상태줄 설정 사용. agy는 프로젝트 명령 훅도 지원 | `PreInvocation` 생각, `PostToolUse` 작업/오류, `PostInvocation` 대기, `Stop` 완료/오류/작업 지속 | 등록된 일반 알림·결정 미지원. 권한은 agy에서 결정 |
| Gemini CLI | `.gemini/settings.json` 명령 훅 | `SessionStart` 대기, `BeforeAgent` 생각, 도구 전후 작업/오류, `AfterAgent` 대기, `SessionEnd` 종료. 일반 완료 애니메이션 미지원 | `Notification` 표시. 오버레이 결정 미지원 |
| Cursor Agent | `.cursor/hooks.json` 명령 훅 | 시작·제출·도구 전후, `stop` 완료 또는 상태가 오류면 오류, 종료 및 서브 작업 | 일반 알림·결정 미지원 |
| GitHub Copilot CLI | Copilot 홈 `hooks/hooks.json` 명령 훅 | `sessionStart`, `userPromptSubmitted`, 도구 전후, `agentStop`, `errorOccurred`, `sessionEnd`, 서브 시작/종료 | 일반 알림 미지원. `permissionRequest` 결정, 기존 권한 훅과의 충돌 조건 있음 |
| OpenCode | XDG 설정의 OpenCode 로컬 플러그인 | `session.created` 대기, busy 생각, 도구 작업/오류, 루트 idle 완료, 삭제/서버 종료로 정리, 자식은 headless | 일반 알림 미지원. `permission.asked`의 역방향 브리지로 결정 |
| CodeBuddy | `.codebuddy/settings.json` 명령 훅, HTTP 권한 훅 | 시작·제출·도구·`Stop`·`SessionEnd` 및 압축 | 일반 알림. 로컬 HTTP 사용 시 결정, 사용자 URL은 별도 수신처 |
| WorkBuddy | `.workbuddy-ai/settings.json` 또는 레거시 `.workbuddy/settings.json` 명령 훅 | 시작·제출·도구·`Stop`·`SessionEnd` 및 압축 | 일반 알림·수동 승인 안내. 오버레이 결정 미지원 |
| Kiro CLI | `.kiro/agents/`의 훅 포함 프로필을 직접 선택 | `agentSpawn` 대기, `userPromptSubmit` 생각, 도구 전후, `stop` 완료 | 일반 알림·결정 미지원 |
| Kimi Code | 현대형 `KIMI_CODE_HOME` 또는 `.kimi-code/config.toml`, 레거시 `.kimi/config.toml` | 시작·제출·도구·오류·서브 작업·완료·종료. 현대형 `Interrupt` 대기, `PermissionResult` 승인 대기 해제 | 일반 알림·수동 승인 안내. 현대형 직접 이벤트, 레거시는 명시 필드 또는 도구 후속 이벤트 지연 추론 |
| Qwen Code | `.qwen/settings.json` 명령 훅 | 시작·제출·도구·`Stop`·`SessionEnd` | 일반 알림은 훅 등록 후에도 송신 단계에서 제외. `PermissionRequest` 결정 |
| CodeWhale | `.codewhale/config.toml` 명령 훅 | `session_start`, `message_submit`, 도구 전후/오류, `session_end`, 압축 전환 | 모드 신호는 완료 비주얼. 일반 권한 안내·결정 미지원 |
| Qoder CLI | `.qoder/settings.json` 명령 훅 | 시작·제출·도구/실패·`Stop`·`SessionEnd` | 일반 알림과 `PermissionRequest`·`PermissionDenied` 수동 알림. 결정 미지원 |
| Reasonix | `REASONIX_HOME`, Windows 사용자 설정 또는 `.reasonix/settings.json` | 시작·제출·도구·`Stop`·`SessionEnd`·압축, `SubagentStop` 복귀 | 일반 알림. 결정 미지원 |
| QoderWork | `.qoderwork/settings.json` 명령 훅 | 시작·제출·도구/실패·`Stop`·`SessionEnd` | 일반 알림. 권한 이벤트는 작업 상태 유지, 결정 미지원 |
| MiMo Code | XDG 설정의 MiMo 로컬 플러그인 | OpenCode와 동일한 이벤트 계열. 별도 에이전트와 세션으로 분리 | 일반 알림 미지원. 역방향 브리지로 결정 |
| Pi | `.pi/agent/extensions/`의 TypeScript 확장, 대화형 UI 또는 TTY 필요 | `session_start`, `before_agent_start`, 도구 이벤트, `agent_end`, `session_shutdown` 및 압축 | 일반 알림·결정 미지원 |
| OpenClaw | `OPENCLAW_CONFIG_PATH` 또는 `.openclaw/openclaw.json` 플러그인 | 시작·모델 호출·도구/오류·압축·종료, `model_call_ended` 이후 완료 디바운스 | 일반 알림·결정 미지원 |
| Hermes Agent | Hermes 홈의 Python 플러그인 | 세션 시작/리셋, 모델·도구 실행, `on_session_end` 완료/오류, finalize 종료 | `clarify` 응답과 설정된 도구의 조건부 결정. 일반 알림 미지원 |
| Claude Code | `CLAUDE_CONFIG_DIR` 또는 `.claude/settings.json`, 명령·HTTP 훅, 상태줄 | 시작·제출·도구/실패·`Stop`·`SessionEnd`, 서브 작업, 압축 | `Notification`·`Elicitation`, `PermissionRequest` 결정 |
| Codex CLI | `CODEX_HOME` 또는 `.codex/hooks.json`의 공식 신뢰 훅, JSONL 보완 | 시작·제출·도구·`Stop`/완료, 중단은 로그 보완, 프로세스 정리로 종료 | 공식 권한 훅의 intercept 모드에서 결정. native 모드는 도구에서 결정 |

## 광고 활동 신호 후보

두 비교군만 CLI v0.2.16에서 활동 시작·종료를 기록한다. 아래 선택 연동의 신호는 후속 실기 확인 후보이며, 애드워드 상태 변화만으로 활동이나 리워드를 활성화할 수 없다. 후보 검증 시 동일 세션의 중복 시작, 첫 도구 없는 요청, 오류·취소·프로세스 종료에서 종료가 빠지는지 확인한다. 독립 종료 신호가 없으면 해당 제약을 표시한다. [표시 런타임](../../apps/client-desktop/src/clawad-ad-runtime.js) · [제품 지원 범위](../../apps/client-desktop/README.md)

| 에이전트 | 시작 후보 → 종료 후보 |
| --- | --- |
| Antigravity CLI | `PreInvocation` → 정상/오류 `Stop`. `fullyIdle:false`는 종료에서 제외. `PostInvocation`의 후속 작업 여부는 실기로 확인 |
| Gemini CLI | `BeforeAgent` → `AfterAgent`, 보완 `SessionEnd` |
| Cursor Agent | `beforeSubmitPrompt` → 최종 `stop` 또는 `sessionEnd`. 오류·자동 계속 분리 |
| GitHub Copilot CLI | `userPromptSubmitted` → `agentStop`/`errorOccurred`/`sessionEnd` |
| OpenCode, MiMo Code | 루트 `session.status:busy` → `session.idle`/`session.error`/세션 제거. 자식 세션 제외 |
| CodeBuddy, WorkBuddy, Qwen Code, Reasonix | `UserPromptSubmit` → `Stop`/`SessionEnd`. 오류와 강제 종료 보완 필요 |
| Kiro CLI | `userPromptSubmit` → `stop`. 별도 종료 이벤트 없음 |
| Kimi Code | `UserPromptSubmit` → `Stop`/`StopFailure`/`SessionEnd`, 신형 `Interrupt` 확인 |
| CodeWhale | `message_submit` → `session_end`/`on_error`. 턴 완료 전용 신호가 없어 턴 단위 사용 보류 |
| Qoder CLI, QoderWork | `UserPromptSubmit` → `Stop`/`SessionEnd`. 도구 실패는 턴 지속 여부 확인 |
| Pi | `before_agent_start` → `agent_end`/`session_shutdown`. 대화형 세션 한정 |
| OpenClaw | `model_call_started` → 최종 `model_call_ended` 또는 `session_end`. 한 턴의 여러 호출을 구분 |
| Hermes Agent | `pre_llm_call` → `on_session_end` 또는 finalize. `post_llm_call` 뒤 계속 작업하는 경우 제외 |
| Claude Code | **CLI 활동 지원**. `UserPromptSubmit` → `Stop`/`StopFailure`/`SessionEnd` |
| Codex CLI | **CLI 활동 지원**. `UserPromptSubmit` → `Stop`/`SessionEnd`. 실행 버전의 공식 종료 발생과 강제 종료 보완은 재확인 |

## 재현 절차

### Antigravity 인증 격리 재시험

Google 문서에서 agy는 프로젝트 루트의 `.agents/hooks.json`, 홈의 `.gemini/config/hooks.json`, 플러그인 훅을 지원한다. 로드된 훅은 TUI의 `/hooks`에서 읽기 전용으로 확인할 수 있다. `--settings`는 세션의 `settings.json` 키를 덮어쓰는 옵션이다. CLI는 `settings.json`의 `hooks` 키를 로드하지 않는다. 프로젝트 훅이나 세션 설정으로 전역 훅을 제외하는 방법은 공식 문서에서 확인되지 않았다. [Google Antigravity 훅](https://antigravity.google/docs/hooks/?tab=cli) · [CLI 설정](https://antigravity.google/docs/settings/?tab=cli)

실측한 기존 프로필에는 활성 수명주기 훅 그룹이 하나 있었다. 기존 홈은 로그인 상태 확인에만 사용했다. 별도 홈과 빈 작업 폴더에서 `.agents/hooks.json`에 로컬 표식만 쓰는 훅을 두고, 파일로 전달한 `--settings`와 함께 합성 요청을 보냈다. 자격이 없는 새 홈에서는 훅 표식 없이 인증 단계에서 종료했다. 기존 전역 훅 파일과 CLI 설정 파일은 전후 바이트가 일치했다. 후속 로컬 모의 모델 시험에서 실제 훅·상태·Chromium 프레임은 확인했다. 공식 계정 로그인 상태의 실기와 배포 앱 화면은 아래 절차로 재시험한다. [CLI 로그인 상태 확인](https://antigravity.google/docs/install/#signing-in-and-checking-status-from-the-shell)

1. 전용 macOS 테스트 VM에서 agy 1.5.30을 실행한다. 승인된 테스트 계정으로 정상 로그인한 뒤 같은 환경의 `agy login --status`가 0인지 확인한다. VM에 기존 사용자의 홈이나 키체인을 연결하지 않는다.
2. 빈 작업 폴더의 `.agents/hooks.json`에 v0.2.18 태그의 [Antigravity 설치기](../../apps/client-desktop/hooks/antigravity-install.js)로 생성한 관리 그룹을 넣는다. 설치기의 `configPath` 옵션을 프로젝트 파일로 지정하면 테스트 전역 훅에 중복 등록할 필요가 없다. agy TUI의 `/hooks`에서 테스트 그룹만 활성 상태인지 확인한다. 다른 전역·플러그인 수명주기 훅이 활성이라면 요청을 시작하기 전에 테스트 프로필을 다시 준비한다.
3. VM에서 v0.2.18 테스트 오버레이 또는 같은 태그의 상태 처리기를 포함한 전용 루프백 수신기 한 개만 시작한다. 해당 프로필의 런타임 포트와 수신 포트를 맞추고, `CLAWAD_DATA`는 VM 전용 빈 디렉터리로 지정한다. 호스트 오버레이로 포트를 전달하거나 테스트 VM에서 수거기를 실행하지 않는다.
4. 같은 작업 폴더에서 `agy --mode plan --disable-slash-commands --print "$QA_PROMPT" --print-timeout 20s`로 도구 없는 합성 요청 한 건을 보낸다. `QA_PROMPT`에는 파일이나 도구 호출을 요구하지 않는 짧은 입력을 지정한다. `PreInvocation` → `UserPromptSubmit`, `PostInvocation` → `AfterAgent`, `Stop`과 그때의 세션 상태를 각각 확인한다. 이벤트가 들어와도 실제 앱 창을 관찰한 경우에만 애드워드 화면 결과를 별도로 기록한다.

### macOS·Windows 실기 재시험

1. 제품 사용자와 분리된 테스트 OS 계정 또는 VM을 준비한다. OS/아키텍처에 맞는 v0.2.18 앱과 CLI v0.2.16, 테스트하려는 에이전트 버전을 적는다. 격리 데이터 디렉터리를 `CLAWAD_DATA`로 지정하고 테스트용 광고 데이터만 넣는다. macOS와 Windows 각 아키텍처의 실제 테스트 기기와 쉘을 적는다. 테스트 계정에 허용된 인증만 사용한다.
2. 에이전트 설치 전 Agents 설정의 후보 노출을 기록한다. 설치 후 실행 파일 배너와 후보 노출, 검색 위치를 확인한다. `agent`처럼 별칭이 겹치는 경우 배너와 실제 제품을 함께 대조한다. 등록 파일과 상태줄을 테스트 계정 안에서 백업하고, 별도 더미 훅과 상태줄을 넣어 보존을 검사한다. Kimi는 신형과 레거시를 별도 프로필로 반복하고, Kiro는 훅이 포함된 프로필을 선택한다. Pi는 대화형 TUI로 실행한다.
3. Agents에서 연결하고 등록 이벤트·상태줄을 비교한다. 앱을 재시작해 중복 등록과 재연결을 확인한다. 에이전트만 끈 뒤 새 요청으로 수신 차단을 확인하고 등록 파일을 비교한다. 다시 켜면 동일 요청의 새 이벤트가 들어와야 한다. 해제 뒤 관리 항목 제거 여부와 별도 훅·상태줄을 비교한다. 설치 전 백업을 복원하고 파일 해시와 테스트 프로세스 종료를 확인한다.
4. 각 행에서 새 합성 세션을 열어 시작 → 도구 없는 답변 → 읽기 전용 도구 → 도구 실패 → 정상 완료를 순서대로 실행한다. 진행 중 취소와 테스트 프로세스 강제 종료를 별도로 재현한다. 기록은 이벤트명, 요청 상태, HUD 세션 상태, 화면 애니메이션, 대기 복귀까지 걸린 시간만 남긴다. Antigravity는 백그라운드 작업 중·후 `Stop`, Gemini는 `AfterAgent` 직후, Cursor는 오류 상태의 `stop`을 대조한다.
5. 지원되는 조합마다 일반 알림, 승인 대기 화면, 일회 허용, 거절을 서로 다른 시도로 확인한다. 오버레이 결정 기능이 없는 조합에서는 네이티브 승인 흐름을 기록한다. Kimi 신형 직접 이벤트와 레거시의 빠른/지연 후속 이벤트를 구분한다. Windows에서 등록은 됐으나 송신이 없으면 해당 에이전트가 실제 사용한 PowerShell·cmd·Git Bash의 훅 종료 코드와 로컬 수신 여부를 확인한다.
6. 두 에이전트, 세 세션, 부모/서브 작업을 순서대로 겹친다. 한 세션 종료·취소가 나머지 HUD와 작업 상태를 바꾸는지 대조한다. 테스트 OS를 절전·복귀하고 세션이 유지되거나 정리되는 시점을 기록한다. 실제 서브 작업 실행, 취소·강제 종료 및 절전 복귀는 이번 실기에서 미검증이다.
7. 격리된 테스트 계정의 Claude·Codex를 실행하지 않고 선택 연동만 켰을 때 활동 파일의 존재 여부를 확인한다. 다음에는 비교군 한 종, 마지막에는 두 종 모두를 켠다. 하나를 끝내도 나머지가 활성인 동안에는 활동 판정이 유지돼야 한다. GUI 광고 확인이 필요한 경우 로컬 합성 캐시와 렌더 확인만 사용한다. 릴리스 상태, 경로·자격·세션 ID·합성 프롬프트와 응답이 가려진 결과만 첨부한다.

### 다시 실행할 수 있는 모의 시험

- 저장소 루트에서 `node docs/qa/claw-292-headless-smoke.cjs`를 실행한다. macOS용이며 로컬 포트 23334가 사용 중이면 시작에 실패한다. 격리 프로필·기존 훅·기존 상태줄을 합성하고, 이벤트와 상태 처리 결과만 출력한다. 테스트 훅의 소켓은 전용 수신기만 연결할 수 있다. 실제 모델 요청이나 앱 창 없이 실행하며 종료 시 테스트 디렉터리를 지운다.
- 각 연동별 설치기·훅·플러그인 테스트는 `apps/client-desktop/test/`의 해당 이름을 사용한다. 우선 `node --test test/antigravity-{install,hook}.test.js test/gemini-{install,hook}.test.js test/cursor-install.test.js test/copilot-{install,hook}.test.js test/opencode-family-core.test.js test/state-kimi-permission.test.js test/windows-{audit-554,uninstall-cleanup}.test.js test/clawad-ad-runtime.test.js`를 실행한다. Windows 실기에서는 PowerShell 관련 skip 여부와 이유를 확인한다.
- 광고의 격리 비교는 허용된 v0.2.16 테스트용 배포 CLI의 로컬 활동 훅에 두 합성 세션의 시작과 종료를 각각 전달한다. 수거기와 네트워크 동기화는 실행하지 않는다. 오버레이 `isWorkRunning`을 각 전환에서 호출하고 비활성 → 활성 → 첫 세션만 종료했을 때 활성 → 둘 다 종료했을 때 비활성을 확인한다. 렌더 ACK·표시 구간은 저장소의 광고 런타임 모의 테스트로 확인한다.

### 실제 Gemini CLI와 agy의 로컬 모델 재현

1. macOS의 임시 디렉터리에 공식 Gemini CLI 0.73.0을 `npm install --prefix "$QA_PREFIX" --no-save @google/gemini-cli@0.73.0`로 설치하거나, 설치된 agy 1.5.30 실행 파일을 준비한다. `QA_AGENT`에 해당 절대 경로를 넣는다. `QA_PROMPT`에는 한 줄 답변을 요청하는 무해한 합성 입력을 넣는다.
2. 저장소 루트에서 `node docs/qa/claw-292-local-model-smoke.cjs gemini`를 실행한다. Antigravity 재현은 마지막 인자를 `agy`로 바꾼다. 시험용 포트 23334와 24392 중 하나라도 사용 중이면 실행을 중단한다. Gemini는 격리 홈의 신뢰 파일에 이 시험에서 만든 빈 작업 폴더만 등록한다.
3. 화면 경로까지 확인하려면 `apps/client-desktop`에서 `npm ci`로 Electron을 검증 설치한다. `QA_NODE`를 Node.js 실행 파일의 절대 경로로 지정하고, 저장소 루트에서 `apps/client-desktop/node_modules/.bin/electron docs/qa/claw-292-local-model-smoke.cjs gemini` 또는 `agy`를 실행한다. Electron이 부모 프로세스일 때는 훅 명령의 Node도 그 절대 경로여야 한다. 각 훅 이벤트의 요청 상태·세션 상태, 로컬 모델 요청 횟수, 캡처가 확인된 프레임 상태만 출력한다. 스크립트가 종료되면 테스트 설정을 복원하고 전용 홈·브라우저 프로필을 제거한다.

### Codex 격리 프로필의 훅 신뢰

Codex는 `hooks.json`에 명령을 적어도 `[hooks.state]`의 `trusted_hash`가 없으면 그 명령을 실행하지 않는다. 이번 실측은 사용자 홈이 아니라 임시 `CODEX_HOME`에서만 했다. 설치기가 쓴 명령과 시험용 기존 명령마다 격리 `config.toml`에 신뢰 해시를 기록한 뒤 `SessionStart`·`UserPromptSubmit`·`Stop`이 들어왔다. 사용자 프로필에서 같은 확인을 하려면 Codex TUI의 `/hooks`로 그 명령을 검토한다. 기존 홈의 해시나 설정을 복사하지 않는다.

### OpenCode 2 플러그인 로드

2.5.1은 등록된 플러그인 경로를 읽은 뒤 기본 내보내기가 함수이면 거부한다. 로그의 요구 형태는 `id`와 `effect` 또는 `setup`이 있는 객체다. 이 거부가 난 실행에서는 모의 모델 응답만 있고 오버레이 이벤트는 0건이다. 1.19.6은 같은 격리에서 40초 안에 응답하지 않았다.

### 전체 테스트 메모

| 검사 | Electron 실행 파일이 없었던 첫 검사 | Electron 41.10.2 설치 후 | 이번 재실행 |
| --- | --- | --- | --- |
| 전체 `npm test` | 5,199건 중 통과 5,148건, 실패 32건, 건너뜀 19건 | 5,474건 중 통과 5,435건, 실패 20건, 건너뜀 19건 | 5,474건 중 통과 5,435건, 실패 20건, 건너뜀 19건 |
| 연동 중심 | 942건 중 통과 930건, 실패 0건, 건너뜀 12건 | 942건 중 통과 930건, 실패 0건, 건너뜀 12건 | 훅·설치·플러그인 파일 69개, 1,431건 중 통과 1,419건, 실패 0건, 건너뜀 12건 |

제품 소스의 변경 없이 Electron 의존성을 설치하고 전체를 재실행했다. 이번 재실행의 전체 결과는 그 숫자와 같다. 모듈 초기화 오류가 사라져 이전에는 로드하지 못한 테스트도 실행됐다. 남은 실패 20건은 테마 SVG/좌표 5건, Codex Pet 시작 테마 검사 1건, Windows 빌드 명령 기대값 1건, 상태·스냅샷·DND·테마 전환 검사 13건이다. 연동 파일만 다시 모은 실행도 실패가 없었다. 건너뜀 12건은 이전과 같다. Windows PowerShell 전용 실행 테스트는 macOS에서 계속 건너뛰었다. [테마 테스트](../../apps/client-desktop/test/hit-geometry.test.js) · [부팅 테마](../../apps/client-desktop/test/main-codex-pet-theme-sync.test.js) · [패키징](../../apps/client-desktop/test/package-build-config.test.js) · [상태](../../apps/client-desktop/test/state.test.js)
