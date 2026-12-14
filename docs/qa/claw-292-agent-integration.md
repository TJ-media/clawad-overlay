# CLAW-292 에이전트 연동 QA

검증 기준은 오버레이 **v0.2.18**, CLI **v0.2.16**, 기본 애드워드 테마다. macOS 15.7.9 ARM64와 Node.js 24.13.0에서 확인했다. 오버레이의 상태 처리와 설치기는 v0.2.18 태그 소스를 사용했고, 활동 비교에는 v0.2.16 배포 CLI를 사용했다. macOS ARM64 앱 번들은 내려받아 확인했으며 Electron 앱 창과 HUD를 띄우는 검증은 수행하지 않았다. Windows 실기 환경은 확인되지 않았다. [CLAW-292](https://whatsuphouse.atlassian.net/browse/CLAW-292) · [오버레이 v0.2.18](https://github.com/TJ-media/clawad-overlay/releases/tag/v0.2.18)

## 관찰 결과

- **Antigravity CLI 1.5.30 실기**. 기존 홈의 `agy login --status`는 종료 코드 0, 격리 홈은 1이었다. 새 빈 작업 폴더에 프로젝트 훅과 세션 설정을 넣어도 격리 홈의 합성 요청은 인증 단계에서 종료 코드 1을 반환했다. 프로젝트 훅 실행 및 테스트 수신 이벤트는 0건이다. [격리 조건과 재시험](#antigravity-인증-격리-재시험)
- **Antigravity 훅과 애드워드 상태 처리 모의**. 빈 프로필에서는 설치가 보류됐다. 격리된 설정을 준비한 뒤 명령 훅 4개를 등록했고 재등록에서는 같은 4개를 건너뛰었다. 별도 훅 그룹과 기존 상태줄을 보존했다. 끄기에서는 이벤트 수신을 무시하고 해당 세션을 정리했으며 설정 바이트를 비교했다. 다시 켜면 새 요청을 수신했다. 제거 시 관리 그룹 1개를 제거하고 기존 그룹·상태줄을 확인했다. 제거 직전 백업을 검사했고, 마지막에 테스트 설정을 백업과 바이트 단위로 일치시켰다.
- **Gemini CLI 설치 시도**. 기존 실행 파일을 찾지 못했다. 임시 npm 설치 중 디스크 용량 오류(`ENOSPC`)가 있었으며 실행 가능한 버전을 확인하지 못했다. 실패한 Gemini 설치물과 이 작업 전용 캐시를 정리했다. 모의 `AfterAgent`는 대기로 돌아왔고, 완료 애니메이션용 이벤트를 보내지 않았다.
- **Cursor·Copilot·OpenCode 발견 검사**. `cursor-agent`, `copilot`, `opencode` 실행 파일을 찾지 못했다. 현 기기의 `agent` 1.0.112는 버전 배너에서 Grok으로 확인됐다. 나머지 설치는 디스크 제약을 고려해 보류했다.
- **Claude Code 2.1.346·Codex CLI 0.177.4 실기**. 격리 설정으로 각 한 번 합성 요청을 시도했다. 둘 다 인증이 필요해 요청을 완료하지 못했다. 훅과 비교군 활동의 판정 근거는 아래 모의 시험에 있다.
- **동시성·광고 분리 모의**. 실제 훅 스크립트 두 종류에서 세 개의 합성 세션을 로컬로 송신했다. 두 종류가 같은 합성 ID를 써도 별개 세션이었고 Gemini 종료로 해당 세션만 제거됐다. 선택 훅 실행 중 격리 광고 데이터 디렉터리가 비어 있었다. 별도 격리 디렉터리에서 CLI 활동 시작을 두 번 순차 호출한 뒤 하나를 종료해도 활성 상태가 유지됐으며, 둘 다 종료하면 strict 활동이 즉시 비활성으로 돌아왔다. 배포 CLI의 로컬 활동 훅만 호출했다.
- **Windows 대체 근거**. 접근 가능한 Windows 실행 환경과 PowerShell을 발견하지 못했다. macOS에서 Windows 대상 명령 생성 및 제거 스크립트 배선 테스트를 실행했다. Windows 쉘 실행이 필요한 테스트는 건너뛰었다. 제품의 Windows 지원 여부와 이번에 실기로 확인한 범위는 아래 행별로 구분한다.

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

**실기 판정**은 에이전트와 배포 오버레이의 전체 연결을 기준으로 한다. 이번 실행에서 이 기준을 통과하거나 제품 실패로 확정한 조합은 0건이다. 인증·설치·OS 제약은 미검증 사유다. **모의**는 합성 입력으로 실행한 결과이며, **정적**은 배포 태그 기준 예상이다. 표의 연결 방식별 설정 위치, 예상 이벤트, 일반 알림과 승인은 [연결 안내용 기능 목록](#연결-안내용-기능-목록)에서 같은 제품 이름으로 찾을 수 있다. [광고 활동](#광고-활동-신호-후보)은 두 비교군을 제외하면 현 버전의 생산 경로에서 미지원이다.

| 에이전트 | OS | 확인한 에이전트 버전 / 실기 판정·재시험 조건 | 실제 관찰·증빙 | 설정 보존·해제 |
| --- | --- | --- | --- | --- |
| Antigravity CLI | macOS | 1.5.30 / 미검증. 전용 테스트 프로필을 별도로 인증해야 함 | 프로젝트 훅을 둔 격리 요청은 인증 단계에서 종료, 수신 0. 모의 수신·작업 지속·오류·3세션은 위 표 | 기존 홈 훅·설정 바이트 동일. 모의에서 관리 그룹 제거와 테스트 설정 복구 확인 |
| Antigravity CLI | Windows | 미측정 / 미검증. Windows와 격리 계정 필요 | Windows 명령 생성 모의 | Windows 실기 미검증 |
| Gemini CLI | macOS | 미측정 / 미검증. 설치 공간과 테스트 자격 필요 | 설치 시도 용량 제약. 모의 완료→대기와 종료 통과 | 모의 설치기 보존·재등록, 실기 제거 미검증 |
| Gemini CLI | Windows | 미측정 / 미검증. Windows와 Gemini CLI 필요 | Windows 명령 생성 모의, 완료→대기는 macOS 모의 근거 | Windows 실기 미검증 |
| Cursor Agent | macOS | 미측정 / 미검증. Cursor 실행 파일과 테스트 자격 필요 | `cursor-agent` 미발견. `agent` 배너는 Grok 1.0.112. 설정 등록 모의, 오류 종료는 정적 | 타사 훅 보존 모의, 실기 제거 미검증 |
| Cursor Agent | Windows | 미측정 / 미검증. Windows와 Cursor CLI 필요 | Windows 명령 생성 모의, 오류 종료는 정적 | Windows 실기 미검증 |
| GitHub Copilot CLI | macOS | 미측정 / 미검증. CLI와 테스트 자격 필요 | 실행 파일 미발견. 설정·실패·서브 훅 모의 | 모의 재등록·타사 훅 보존, 실기 제거 미검증 |
| GitHub Copilot CLI | Windows | 미측정 / 미검증. Windows와 Copilot CLI 필요 | Windows 명령 형식 모의 | Windows 실기 미검증 |
| OpenCode | macOS | 미측정 / 미검증. 로컬 설치와 테스트 모델 필요 | 실행 파일 미발견. 플러그인·자식 세션·역방향 브리지 모의 | 모의 플러그인 설정, 실기 제거 미검증 |
| OpenCode | Windows | 미측정 / 미검증. Windows와 OpenCode 필요 | 공용 플러그인 모의 | Windows 실기 미검증 |
| CodeBuddy | macOS | 미측정 / 미검증. CLI와 테스트 자격 필요 | 실행 파일 미발견. 설치·권한 URL 모의 | 모의 사용자 훅 보존, 실기 제거 미검증 |
| CodeBuddy | Windows | 미측정 / 미검증. Windows와 CodeBuddy 필요 | 설치기 모의 | Windows 실기 미검증 |
| WorkBuddy | macOS | 미측정 / 미검증. 앱과 테스트 자격 필요 | 표준 명령·앱 미발견. 신규·레거시 경로와 훅 모의 | 모의 설치, 실기 제거 미검증 |
| WorkBuddy | Windows | 미측정 / 미검증. Windows와 WorkBuddy 필요 | 설치·훅 모의 | Windows 실기 미검증 |
| Kiro CLI | macOS | 미측정 / 미검증. CLI와 훅이 포함된 Kiro 프로필 필요 | 실행 파일 미발견. 프로필 설치기 모의, 실제 선택 미검증 | 모의 프로필 보존, 실기 제거 미검증 |
| Kiro CLI | Windows | 미측정 / 미검증. Windows의 공식 지원 및 설치 가능 여부부터 확인 | 설정·명령 형식 정적·모의 | Windows 실기 미검증 |
| Kimi Code | macOS | 미측정 / 미검증. 신형·구형 실행 파일과 테스트 자격 필요 | 실행 파일 미발견. 두 설정 형태·권한 후속 이벤트 지연 추론 모의 | 모의 설정 보존, 실기 제거 미검증 |
| Kimi Code | Windows | 미측정 / 미검증. Windows와 신형·구형 Kimi 필요 | 설정·지연 추론 모의 | Windows 실기 미검증 |
| Qwen Code | macOS | 미측정 / 미검증. CLI와 테스트 모델 필요 | 실행 파일 미발견. 설치·훅 모의 | 모의 설정 보존, 실기 제거 미검증 |
| Qwen Code | Windows | 미측정 / 미검증. Windows와 Qwen Code 필요 | 설치·훅 모의 | Windows 실기 미검증 |
| CodeWhale | macOS | 미측정 / 미검증. CLI와 테스트 모델 필요 | 실행 파일 미발견. 설정·도구 오류 모의 | 모의 설정 보존, 실기 제거 미검증 |
| CodeWhale | Windows | 미측정 / 미검증. Windows와 CodeWhale 필요 | 설치·훅 모의 | Windows 실기 미검증 |
| Qoder CLI | macOS | 미측정 / 미검증. CLI와 테스트 자격 필요 | 실행 파일 미발견. 훅·오류·수동 권한 알림 모의 | 모의 설정 보존, 실기 제거 미검증 |
| Qoder CLI | Windows | 미측정 / 미검증. Windows와 Qoder 및 실제 훅 쉘 필요 | Git Bash·cmd 명령 형태 모의 | Windows 실기 미검증 |
| Reasonix | macOS | 미측정 / 미검증. CLI와 테스트 모델 필요 | 실행 파일 미발견. 설치·훅 모의 | 모의 설정 보존, 실기 제거 미검증 |
| Reasonix | Windows | 미측정 / 미검증. Windows와 Reasonix 필요 | Windows 설정 위치·명령 모의 | Windows 실기 미검증 |
| QoderWork | macOS | 미측정 / 미검증. 앱과 테스트 자격 필요 | 표준 명령·앱 미발견. 설치·훅 모의 | 모의 설정 보존, 실기 제거 미검증 |
| QoderWork | Windows | 미측정 / 미검증. Windows와 QoderWork 필요 | 설치·훅 모의 | Windows 실기 미검증 |
| MiMo Code | macOS | 미측정 / 미검증. CLI와 테스트 모델 필요 | 실행 파일 미발견. 플러그인 설정 선택·세션 분리 모의 | 모의 플러그인 등록, 실기 제거 미검증 |
| MiMo Code | Windows | 미측정 / 미검증. Windows와 MiMo Code 필요 | 공용 플러그인 모의 | Windows 실기 미검증 |
| Pi | macOS | 미측정 / 미검증. CLI와 상호작용 세션 및 테스트 모델 필요 | 실행 파일 미발견. TUI 조건·확장 모의 | 모의 확장 설치, 실기 제거 미검증 |
| Pi | Windows | 미측정 / 미검증. Windows와 Pi TUI 필요 | 확장 코어 모의 | Windows 실기 미검증 |
| OpenClaw | macOS | 미측정 / 미검증. 설치와 격리된 로컬 TUI 필요 | 실행 파일 미발견. 플러그인·세션 완료 디바운스 모의 | 모의 플러그인 설치, 실기 제거 미검증 |
| OpenClaw | Windows | 미측정 / 미검증. Windows와 로컬 TUI 필요 | 플러그인 모의 | Windows 실기 미검증 |
| Hermes Agent | macOS | 미측정 / 미검증. 설치와 허용된 테스트 모델 필요 | 실행 파일 미발견. Python 플러그인 모의 | 모의 플러그인 설치, 실기 제거 미검증 |
| Hermes Agent | Windows | 미측정 / 미검증. Windows의 공식 지원과 Python 플러그인 실행 조건부터 확인 | 플러그인 모의 | Windows 실기 미검증 |
| Claude Code | macOS | 2.1.346 / 미검증. 격리 계정 인증 필요 | 실기 요청 인증 단계 종료. CLI 활동 시작·종료는 모의 통과 | 기설치 프로필 분리, 실기 설정 등록·제거 미검증 |
| Claude Code | Windows | 미측정 / 미검증. Windows와 Claude Code 필요 | 설치 및 해제 배선 검사, PowerShell 실행 미검증 | Windows 실기 미검증 |
| Codex CLI | macOS | 0.177.4 / 미검증. 격리 계정 인증·공식 훅 신뢰 필요 | 실기 요청 인증 단계 종료. CLI 활동 시작·종료는 모의 통과 | 기설치 프로필 분리, 실기 설정 등록·제거 미검증 |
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

실측한 기존 프로필에는 활성 수명주기 훅 그룹이 하나 있었다. 기존 홈은 로그인 상태 확인에만 사용했다. 별도 홈과 빈 작업 폴더에서 `.agents/hooks.json`에 로컬 표식만 쓰는 훅을 두고, 파일로 전달한 `--settings`와 함께 합성 요청을 보냈다. 자격이 없는 새 홈에서는 훅 표식 없이 인증 단계에서 종료했다. 기존 전역 훅 파일과 CLI 설정 파일은 전후 바이트가 일치했다. 인증된 모델 실행, 실제 agy 훅의 오버레이 수신, 애드워드 화면은 모두 미검증이다. [CLI 로그인 상태 확인](https://antigravity.google/docs/install/#signing-in-and-checking-status-from-the-shell)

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

### 전체 테스트 메모

격리 환경에서 연동 설치기·훅·플러그인·광고 런타임·상태 라우팅·Windows 대체 검사를 대상으로 942건 중 930건이 통과했고 12건을 건너뛰었다. 실패는 0건이었다. 별도로 전체 `npm test` 5,199건 중 통과 5,148건, 실패 32건, 건너뜀 19건이었다. 테스트 대상 제품 파일은 `develop` 기준과 동일했다. 전체 검사에는 Electron 실행 파일 설치를 생략해 생긴 모듈 초기화 오류와 테마·상태 및 설치 구성 테스트 실패가 포함됐다.
