# Alkahest

[English](./README.md) · **한국어**

> 코드에서 제품을 역으로 복원해, 사람이 제품 결정을 내리게 한다.

UI 코드베이스를 **정적 분석**해 **제품 지도(Product Map)** 를 만드는 CLI입니다.
화면을 노드로, 화면 간 이동과 화면이 부르는 API/데이터 호출을 엣지로 뽑아내, **호스팅 뷰어([alkahest.app](https://alkahest.app))** 의 인터랙티브 그래프로 보여주고 PRD·요구사항 작성을 돕습니다. 스캔은 로컬에서 무료로 돌지만, **지도를 보는 곳은 호스팅 뷰어**입니다 — 가입하고 `alkahest login` 한 뒤 `publish` 하면 공유 링크가 나옵니다.

플랫폼은 **어댑터로 확장**합니다 — **현재 21개**: React(Next.js·React Router·Remix), Vue(Nuxt·Vue Router), Angular, Svelte, Astro, React Native, SwiftUI/UIKit, Jetpack Compose, Flutter, 서버사이드 Django/Flask/Rails(+ 순수 HTML). 데이터 모델이 플랫폼 무관이라 새 프레임워크는 어댑터 하나만 추가하면 됩니다.

레퍼런스들(graphify·codegraph·Understand-Anything)이 *코드 심볼* 그래프라면, Alkahest는 한 단계 위 **화면(screen) 레벨의 제품 이해**를 목표로 합니다 — 대상 사용자는 **PM/기획자**.

```
화면(Screen) ──이동(Link/router.push/redirect)──▶ 화면(Screen)
     │
     └──호출(fetch/useQuery/server action)──▶ 리소스(API 엔드포인트/데이터)
```

## 2-레이어 그래프

- **노드**: `Screen`(route/page) · `Resource`(화면이 부르는 API·데이터)
- **엣지**: `Transition`(화면→화면 이동) · `Call`(화면→리소스 호출)
- 여러 화면이 같은 리소스를 부르면 노드를 공유 → "어떤 화면들이 `/api/orders`를 함께 쓰는가"가 그래프로 드러납니다(데이터 의존성·변경 영향).

## 키 불필요 — 추론은 에이전트가

핵심 산출물 `map.json`은 **결정론적이라 LLM 키가 필요 없습니다.** Alkahest는 LLM을 직접 호출하지 않습니다. 요약·PRD·요구사항 같은 서술형 출력이 필요하면, **에이전트**가 추론합니다 — 에이전트를 Alkahest MCP 서버(alkahest.app 에 호스팅)에 연결하면 Claude Code / Codex / Cursor가 발행된 제품 지도를 질의해서 직접 글을 씁니다. 키도, SDK도 없습니다.

```
나 ── "체크아웃 화면 PRD 써줘" ──▶ 에이전트 (Claude Code / Codex)
                                     │  get_screen / who_calls (MCP)
                                     ▼
                      alkahest.app/api/mcp  (발행된 지도를 읽음)
                                     ▲
  alkahest scan → map.json ── publish ┘  (결정론적, 키 없음)
```

## 설치

```bash
npm i -g @cr8rcho/alkahest      # 실행 명령은 `alkahest`
# 설치 없이 실행:  npx @cr8rcho/alkahest <명령>
```

소스에서 (컨트리뷰터):

```bash
git clone https://github.com/cr8rcho/alkahest-cli.git
cd alkahest-cli && npm install && npm run build && npm link
```

## 빠른 시작 (Claude Code)

Claude Code 사용자가 0부터 호스팅 뷰어에서 그래프 + PRD를 공유하기까지:

```bash
# 1. alkahest 설치:  npm i -g @cr8rcho/alkahest   (또는 위처럼 소스 빌드 후 `npm link`)

# 2. 내 프로젝트 루트에서 제품 지도 생성
cd ~/my-next-app
alkahest scan                 # → .alkahest/map.json

# 3. publish — 지도가 "보이는 것"이 되는 순간
#    (먼저 alkahest.app 가입. login이 브라우저를 열면 표시된 코드를 승인.
#     CI처럼 브라우저가 없으면 alkahest.app/home/tokens에서 토큰을 만들어 --token alk_…)
alkahest login
alkahest publish              # → https://alkahest.app/p/<project>  (뷰어에서 공유하기 전까지는 비공개)

# 4. 에이전트 연결 — 이 폴더를 프로젝트에 연결(CLAUDE.md 에 프로젝트 기록)하고, 호스팅 MCP 서버
#    https://www.alkahest.app/api/mcp 를 Claude Code 사용자 스코프에 등록 (기계당 한 번)
alkahest setup
#   그다음 Claude Code 재시작. alkahest 도구를 처음 쓸 때 브라우저로 Alkahest 로그인을
#   요청합니다 (또는 `/mcp` → alkahest → 로그인)
```

이제 **Claude Code에 말만 하면** 됩니다 — 알아서 alkahest MCP 도구를 씁니다:

```
나:  "이 제품 화면들 개요 좀 정리해줘."
        → Claude가 overview 호출 → 구조 요약.

나:  "체크아웃 화면이랑 장바구니 화면 PRD 써줘."
        → Claude가 get_screen / who_calls 로 구조를 읽고,
          각 PRD를 노트로 쓰고(add_note) 그 화면에 연결(link_notes) —
          지도를 열면 노트가 붙어 있음.

나:  "체크아웃 흐름 바꿨어, 지도 갱신해줘."
        → Claude가 셸에서 `alkahest scan && alkahest publish` 를 돌리고
          링크를 돌려줌.
```

요약: **scan → publish → setup → Claude에게 요청.** 키 없음 — 글은 Claude가 쓰고, Alkahest가 지도 옆에 노트로 보관합니다. MCP 도구는 **발행된** 지도를 읽으므로 scan 했으면 publish 하세요.

## 사용법

분석할 프로젝트 루트에서 실행하면, 그 프로젝트 안 `.alkahest/` 에 산출물이 생깁니다.

```bash
alkahest scan          # 분석 → .alkahest/map.json (기본: 증분)
alkahest scan --full   # 기준선 무시하고 전체 재스캔
alkahest login         # 브라우저로 로그인 (alkahest.app에서 승인); 이미 로그인돼 있으면 상태 표시. --force, --no-browser, --token alk_… (CI)
alkahest status        # 로그인 상태 + 이 체크아웃이 어느 프로젝트/맵으로 publish 되는지
alkahest setup [proj]  # 이 폴더를 에이전트용으로 준비: 로그인 확인(필요하면 브라우저 로그인) → 프로젝트 연결 → 호스팅 MCP 서버를 Claude Code에 1회 등록 (멱등; --yes, --no-mcp)
alkahest link [proj]   # publish 없이 이 폴더를 프로젝트에 연결 (.alkahest/project.json + CLAUDE.md 의 프로젝트 블록) — slug 또는 이름, 인자 없으면 선택
alkahest logout        # 저장된 토큰 삭제 (브라우저 로그인 토큰은 서버에서도 revoke; 붙여넣은 토큰은 살아 있음 — 웹에서 revoke)
alkahest publish       # 지도를 hosted 뷰어에 업로드 → 공유 링크 (첫 publish 는 프로젝트를 새로 만듦; 어디에 만들지는 --workspace <slug>)
alkahest notes import <dir>     # Obsidian식 .md 폴더 가져오기: 파일 하나당 노트 하나 (--map, --exclude, --dry-run; 다시 실행하면 갱신 — source_path 속성, 다음은 제목으로 멱등이라 제목을 바꾼 문서도 제자리 갱신; 이미 최신인 파일은 쓰기 호출 없음; `--sources` 는 문서가 사라진 노트를 알려주고 `--prune` 은 그중 삭제된 문서의 노트를 휴지통으로 보냄 — as-built sync 스크립트가 둘 다 넘겨줌)
alkahest preset list            # 설치 가능한 프리셋 목록 — 에이전트가 따르는 묶음 규약 (as-built 문서, llm-wiki)
alkahest preset install <id>    # 프리셋 설치: 계정 스킬 + 노트 맵, 프리셋에 리포 쪽이 있으면 그것까지 (docs/ 스캐폴드, 참조 sync 스크립트, CLAUDE.md 스니펫; --force, --claude-md, --slug) — 전부 공개 기본 기능 위에서 돌아가므로 건너뛰어도 내 설정이 잃는 것은 없음. `alkahest presets` / `alkahest docs init` 은 별칭
alkahest preset update [id]     # 설치된 프리셋 스킬 / 참조 스크립트 / CLAUDE.md 스니펫을 현재 버전으로: 손대지 않은 사본은 교체, 고친 사본은 병합 (내 편집 유지; 편집과 프리셋 변경이 같은 줄에 겹치면 프리셋이 이기고 교체된 줄을 보고; 안전하게 병합할 수 없는 사본 — 직접 다시 쓴 것, 병합하면 실행되지 않는 것 — 은 그대로 두고 프리셋 변경을 출력). as-built sync 스크립트는 프리셋의 엔진이라 항상 교체; 설정은 `scripts/sync-docs-maps.config.mjs` 에 있고 업데이트가 건드리지 않음 (고친 옛 스크립트는 엔진이 같은 노트를 만들 때만 전환; `--adopt` 로 강제). --dry-run, --json, --adopt
alkahest update        # npm 의 최신 릴리스로 업데이트 (--check: 확인만)
```

그 밖의 일 — 이슈, 노트, 댓글, 태스크, 스킬, 맵, 검색, 발행 이력 — 은 에이전트가 [MCP 도구](#에이전트mcp-연동)로 합니다(또는 웹에서). CLI에는 이 기계가 있어야 하는 일만 남아 있습니다: 로그인, 폴더 연결, 소스 스캔, 지도 업로드, 리포에 프리셋 파일 쓰기, 로컬 노트 폴더 가져오기.

> **프로젝트당 여러 맵.** 호스팅 프로젝트는 여러 **코드 맵**과 여러 **이슈** / **노트 맵**을 담는
> 컨테이너입니다(예: 모노레포의 `web` / `api`) — 모두 동등하고 특별한 기본값이 없습니다.
> `alkahest publish --map <slug>` 는 코드 맵을(체크아웃마다 `.alkahest/project.json` 에 기억),
> `alkahest notes import --map <slug>` 는 노트 맵을 고르고, 에이전트는 MCP 도구에 `map` 을 넘깁니다.
> `--map` 을 빼면 CLI가 그 타입의 유일한 맵을 씁니다 — 여러 개일 때만 서버가 `--map` 을 달라고 합니다.
> 각 맵은 `alkahest.app/p/<project>/<map>` 에서 공유됩니다.

> **프로젝트 연결을 잃었다면?** 체크아웃은 프로젝트 slug를 `.alkahest/project.json` 에 기억하지만,
> 새로 클론하거나 프로젝트를 워크스페이스 사이로 옮기면 잃을 수 있습니다. 인자 없이 `alkahest link` 를
> 실행하면 계정의 모든 프로젝트를 보여주고 고르게 하며, `alkahest link <slug>` 는 바로 다시 연결합니다
> (`--slug <slug>` 로 다시 publish 해도 같음). 그리고 `publish` 는 무턱대고 중복을 만들지 않습니다: 체크아웃에
> **연결이 없거나** — 기억한 프로젝트가 **웹에서 삭제됐으면**(옛 slug가 404) — 이 체크아웃과 맞는 프로젝트를 찾아
> 덮어쓰기 전에 묻습니다. CI / 비대화형 실행은 짐작하지 않고 후보를 보여준 뒤 `--slug` 를 쓰라며 멈춥니다.
>
> **워크스페이스가 여럿이라면?** 첫 publish 는 프로젝트를 새로 만드는데, 만들 수 있는 워크스페이스가 둘 이상이면 어디에
> 만들지 묻습니다. `--workspace <slug>` 로 미리 정할 수 있고, 터미널이 아니면 목록을 보여주고 멈춥니다.

### 지도 조작 (호스팅 뷰어)

발행한 지도는 `alkahest.app/p/<project>/<map>` 에서:

- **force-directed 레이아웃** — 노드가 연결 관계에 따라 자연스럽게 자리잡습니다. 시드 고정이라 매번 같은 배치.
- **시작점**은 라벨 앞 `▶` 로 표시 (앱 진입점 / 루트 라우트)
- **호버**: 노드에 올리면 연결된 엣지·이웃이 색으로 강조 (미리보기)
- **클릭**: 화면을 선택해 우측 패널에 기능·이동·호출을 고정 표시
- **드래그**로 노드 이동(연결된 이웃이 따라옴), **휠/핀치**로 확대·축소, 빈 곳 드래그로 이동
- 우상단 **🌗** 라이트/다크 전환, **⤢ 맞춤** 전체 보기
- 엣지: 실선 = 이동, 짧은 점선 = 포함, 긴 점선 = 호출

### 에이전트(MCP) 연동

Alkahest MCP 서버는 **호스팅**됩니다 — 에이전트가 바로

```
https://www.alkahest.app/api/mcp
```

에 붙고 Alkahest 계정으로 로그인합니다(OAuth). CLI는 MCP 서버를 돌리지 않고, 이 서버를 Claude Code에 등록만 합니다. 그러면 에이전트가 발행된 지도를 읽고 **요약·PRD·요구사항을 직접** 작성합니다 — 키 불필요.

**Claude Code** — 리포에서 `setup` 실행:

```bash
alkahest setup my-project-a1b2c3
# 처음이면 서버를 사용자 스코프에 등록 — 다음 리포에서는 `alkahest link <project>` 만 하면 됨
# (같은 등록을 직접:  claude mcp add -s user --transport http alkahest https://www.alkahest.app/api/mcp)
```

Claude Code를 재시작하면 도구를 처음 쓸 때 Alkahest 로그인을 요청합니다(또는 `/mcp`). 이 로그인은 CLI 자체 명령용인 `alkahest login` 과 별개입니다 — 같은 계정을 각각 한 번씩 승인합니다. Claude Code에 `setup` 이 만들지 않은 `alkahest` 서버가 이미 있으면 `setup` 은 건드리지 않고 알려만 주고, 이 리포의 `.mcp.json` 에 옛 로컬 서버용 `alkahest` 항목이 남아 있으면 지울지 묻습니다.

**어느 프로젝트인가.** 호스팅 서버는 폴더를 볼 수 없으므로 프로젝트는 리포의 `CLAUDE.md` 에 적힙니다. `alkahest link`(와 `setup`)가 자기 전용의 작은 블록으로 씁니다:

```
<!-- alkahest project -->
Alkahest project: `my-project-a1b2c3` — pass it as `project` to the alkahest MCP tools. (Written by `alkahest link`; run it again to change the project.)
<!-- /alkahest project -->
```

첫 alkahest 프리셋 블록 바로 위에, 없으면 파일 끝에 들어갑니다(`CLAUDE.md` 가 없으면 만듦). `link` 를 다시 실행하면 이 블록만 바뀝니다. 연결된 리포 밖 — 개인 위키, 이슈 백로그, 코드가 아닌 프로젝트 — 에서는 프로젝트를 지목하면 됩니다. `list_projects` 도구가 slug 목록을 줍니다. 노트·이슈·맵은 프로젝트가 발행된 적이 없어도 됩니다.

**Claude**(웹·데스크톱·모바일) — [Claude 커넥터 디렉터리](https://claude.ai/directory/alkahest)에서 Alkahest를 연결하세요.

**다른 에이전트**(Codex, Cursor, …) — `https://www.alkahest.app/api/mcp` 를 원격(Streamable HTTP) MCP 서버로 추가하고, 요청하면 로그인하세요. OAuth를 못 하는 클라이언트는 토큰을 대신 보낼 수 있습니다 — **[alkahest.app/home/tokens](https://www.alkahest.app/home/tokens)** 에서 만드세요(설정 키 이름은 클라이언트마다 다름):

```json
{
  "mcpServers": {
    "alkahest": {
      "type": "http",
      "url": "https://www.alkahest.app/api/mcp",
      "headers": { "Authorization": "Bearer alk_xxxxx" }
    }
  }
}
```

**도구.** 전체 목록과 각 도구가 하는 일은 **[alkahest.app/docs/agent-tools](https://www.alkahest.app/docs/agent-tools)** 에 있습니다 — 발행된 코드 맵 읽기(`overview`, `get_screen`, `who_calls`), 지도 댓글, 이슈, 노트, 개인 태스크, 스킬, 맵, 검색, "작업 중" 표시. 요약과 PRD는 **노트**입니다: 에이전트가 `add_note` 로 쓰고 `link_notes`(`code:s:<screen id>`)로 화면에 연결합니다. 코드 맵 도구는 **발행된** 지도를 읽으므로 `alkahest scan` 뒤에 `alkahest publish` 를 실행하세요.

**로컬 서버(`alkahest mcp`)에서 넘어온다면?** v0.1.121까지는 CLI가 MCP 서버를 직접 돌렸습니다. 업데이트 후 처음 실행하는 명령이 Claude Code에 등록된 `alkahest mcp` 를 호스팅 주소로 바꿉니다 — 기계당 한 번, stderr에 안내를 남기고 — `alkahest setup` 도 같은 일을 합니다. 다른 방식으로 직접 등록한 항목은 그대로 둡니다. `alkahest mcp` 는 이제 연결 방법만 출력하고 종료합니다. Claude Desktop용 `.mcpb` 번들도 없어졌습니다: Claude Desktop에서도 claude.ai처럼 호스팅 서버를 커스텀 커넥터로 추가하세요.

**CLI 로그인.** `scan` 은 계정이 필요 없습니다. `publish`, `notes import`, `preset install` / `update`(계정 쪽)는 `alkahest login` 을 씁니다 — 브라우저가 열리고, 승인하면 이 기계의 모든 명령이 저장된 로그인을 씁니다(브라우저가 없으면 **[alkahest.app/home/tokens](https://www.alkahest.app/home/tokens)** 에서 토큰을 받아 `alkahest login --token alk_…`). CI에서는 대신 `ALKAHEST_TOKEN=alk_…` 을 설정하세요. 저장된 `alkahest login` 이 이를 이깁니다. 프로젝트가 필요한 명령은 폴더가 연결돼 있지 않으면 `--slug <slug>` 를 받습니다.

> `ALKAHEST_API_URL`(또는 `alkahest login --api <url>`)은 CLI를 다른 백엔드 배포로 향하게 합니다.
> 백엔드는 **이 저장소에 없습니다** — MIT 범위는 스캐너·어댑터·로컬 CLI입니다. 자기 Supabase
> 인스턴스를 상대로 개발하는 게 아니라면 비워두세요. 그러면 CLI가 alkahest.app 과 통신합니다.

## 산출물 — `.alkahest/`

```
.alkahest/
└─ map.json       # 표준 ProductMap (모든 출력의 원천)
```

`map.json`이 스캔의 유일한 산출물입니다 — `publish`가 업로드하는 것이 이 파일이고(소스 코드는 절대 기기를 떠나지 않음), MCP 도구가 읽는 것은 그 발행본입니다. `.alkahest/` 는 `.gitignore` 에 추가하길 권장합니다.

## 증분 스캔

`scan`은 기본 **증분**입니다 — `map.json`의 파일 해시와 비교해 바뀐 화면만 재파싱하고, 나머지는 그대로 보존합니다. `--full` 은 처음부터 다시 스캔합니다.

## 지원 범위 / 한계

어댑터(21개, `src/core/adapters/`), 프레임워크별:

- **React** — Next.js(app·pages router), React Router(Vite/CRA), Remix, 순수 JSX
- **Vue** — Nuxt, Vue Router, Vue SFC · **Angular** · **Svelte**(SvelteKit) · **Astro**
- **React Native** — Expo Router, React Navigation
- **iOS** — SwiftUI, UIKit · **Android** — Jetpack Compose · **Flutter**
- 서버사이드 — **Django**, **Flask**, **Rails** · 순수 멀티페이지 **HTML**

소스 → 그래프 매핑 예시 두 가지:

| 어댑터 | 화면 | 이동 | 호출 |
|---|---|---|---|
| **Next.js app-router** | `app/**/page.tsx` | `<Link>`·`router.push`·`redirect` | `fetch`·query 훅 |
| **SwiftUI** | `struct X: View` | `NavigationLink`·`.sheet`·`.fullScreenCover`·`navigationDestination` | `URL(string:)`·`URLRequest` |

- **한계**: 파일/뷰 단위로 파싱 — 임포트한 자식 컴포넌트 내부의 기능/호출은 아직 미추적. 동적 대상(`router.push(변수)`, `useQuery` 훅의 URL 등)은 "미해결"로 표시.
- 데이터 모델이 플랫폼 무관 — 새 플랫폼은 `src/core/adapters/`에 어댑터 하나 추가하면 됩니다.

## 개발

```bash
npm install
npm run build
node dist/cli.js scan examples/sample-next        # 번들 픽스처로 시험
node dist/cli.js scan examples/next-shell-mini   # 앱 셸: 레이아웃 사이드바 + nav 표 + 얇은 페이지
npm run typecheck
```

설계 단일 출처는 [`ALKAHEST.md`](./ALKAHEST.md) 입니다.

## License

MIT — [LICENSE](./LICENSE) 참조. 이 저장소 전체(스캐너·어댑터·로컬 CLI)가 대상입니다.
alkahest.app 호스팅 서비스는 — 지도 뷰어와 MCP 서버를 포함해 — 별도의 비공개 코드베이스입니다.
