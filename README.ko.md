# Alkahest

[English](./README.md) · **한국어**

> 코드에서 제품을 역으로 복원해, 사람이 제품 결정을 내리게 한다.

UI 코드베이스를 **정적 분석**해 **제품 지도(Product Map)** 를 만드는 CLI입니다.
화면을 노드로, 화면 간 이동과 화면이 부르는 API/데이터 호출을 엣지로 뽑아내, **호스팅 뷰어([alkahest.app](https://alkahest.app))** 의 인터랙티브 그래프로 보여주고 PRD·요구사항 작성을 돕습니다. 스캔은 로컬에서 무료로 돌지만, **지도를 보는 곳은 호스팅 뷰어**입니다 — 가입해 토큰을 만들고 `publish` 하면 공유 링크가 나옵니다.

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

핵심 산출물 `map.json`은 **결정론적이라 LLM 키가 필요 없습니다.** Alkahest는 LLM을 직접 호출하지 않습니다. 요약·PRD·요구사항 같은 서술형 출력이 필요하면, **에이전트**가 추론합니다 — Alkahest를 MCP 서버로 연결하면 Claude Code / Codex / Cursor가 제품 지도를 질의해서 직접 글을 씁니다. 키도, SDK도 없습니다.

```
나 ── "체크아웃 화면 PRD 써줘" ──▶ 에이전트 (Claude Code / Codex)
                                     │  get_screen / who_calls (MCP)
                                     ▼
                                  Alkahest  →  map.json (결정론적, 키 없음)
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

# 4. 에이전트 연결 — Claude Code 사용자 스코프에 MCP 서버 등록 (기계당 한 번.
#    설정 어디에도 토큰·프로젝트가 없음: 로그인과 실행 폴더에서 읽음)
alkahest setup
#   Claude Code 재시작 후 `/mcp`  → 목록에 "alkahest" 표시
```

이제 **Claude Code에 말만 하면** 됩니다 — 알아서 alkahest MCP 도구를 씁니다:

```
나:  "이 제품 화면들 개요 좀 정리해줘."
        → Claude가 overview 호출 → 구조 요약.

나:  "체크아웃 화면이랑 장바구니 화면 PRD 써줘."
        → Claude가 get_screen / who_calls 로 구조를 읽고,
          각 PRD를 작성해 set_prd 로 map.json에 저장.

나:  "publish 해줘"
        → Claude가 publish를 호출하고 링크를 돌려줌. 열어서 화면 노드를
          클릭하면 패널에 방금 쓴 Summary + PRD가 보임.
```

요약: **scan → publish → MCP 등록 → Claude에게 요청.** 키 없음 — 글은 Claude가 쓰고, alkahest가 `map.json`에 저장하고, publish 할 때마다 호스팅 뷰어가 최신을 렌더합니다.

## 사용법

분석할 프로젝트 루트에서 실행하면, 그 프로젝트 안 `.alkahest/` 에 산출물이 생깁니다.

```bash
alkahest scan          # 분석 → .alkahest/map.json (기본: 증분)
alkahest scan --full   # 기준선 무시하고 전체 재스캔
alkahest hook install  # 커밋·머지 시 scan 자동 실행 (diff 자동 갱신)
alkahest mcp           # MCP 서버 실행 (에이전트가 제품 지도를 질의, 키 불필요)
alkahest login         # 브라우저로 로그인 (alkahest.app에서 승인); 이미 로그인돼 있으면 상태 표시. --force, --no-browser, --token alk_… (CI)
alkahest status        # 로그인 상태 + 이 체크아웃이 어느 프로젝트/맵으로 publish 되는지
alkahest setup [proj]  # 이 폴더를 에이전트용으로 준비: 로그인 확인(필요하면 브라우저 로그인) → 프로젝트 연결 → MCP 서버 1회 등록 (멱등; --yes, --no-mcp)
alkahest link [proj]   # publish 없이 이 폴더를 프로젝트에 연결 (.alkahest/project.json) — slug 또는 이름, 인자 없으면 선택
alkahest logout        # 저장된 토큰 삭제 (브라우저 로그인 토큰은 서버에서도 revoke; 붙여넣은 토큰은 살아 있음 — 웹에서 revoke)
alkahest publish       # 지도를 hosted 뷰어에 업로드 → 공유 링크
alkahest projects      # 계정의 워크스페이스·프로젝트 목록 (이동 후 slug 복구 등)
alkahest history       # 코드맵 발행 타임라인 — 언제 발행됐고 뭐가 바뀌었나
alkahest comments pull # 발행된 지도에 달린 댓글 가져오기 → .alkahest/comments.json
alkahest comments promote <ids…>  # 선택한 코멘트들을 이슈맵의 alkahest 이슈 하나로 승격 (그 노드에 타겟) + 링크백 (--title, --map, --type, --status, --force)
alkahest issues pull   # 프로젝트의 Issue Map(그래프형 이슈 트래커) 가져오기 → .alkahest/issues.json
alkahest issues add <제목>      # 이슈 생성 (--parent 에픽, --target s:…/r:…//route, --type/--status)
alkahest issues done <id>       # 이슈 완료 처리 (그 외: status / link / rm)
alkahest issues edit <id>       # 제목 / 본문 / 타입 / 코드맵 타겟 / props / 상위 에픽을 한 번에 수정 (--parent none 으로 분리)
alkahest issues map <id>        # 이슈를 이슈 맵에 올리기 (--map), --remove 로 내리기 (이슈 자체는 삭제되지 않음)
alkahest notes add <제목>       # 프로젝트의 마인드맵 Note Map에 노트 생성 (--body, --parent, --map); 뷰어 캔버스에서 배치/연결
alkahest notes map <slug>       # 풀의 노트를 노트 맵에 올리기 (--map), --remove 로 내리기 (노트 자체는 삭제되지 않음)
alkahest notes delete <slug>    # 노트를 휴지통으로 (소프트 삭제; --reason "<이유>" 필수, 30일간 복원 가능) — restore <slug> 로 복원
alkahest skills list            # 내 스킬 목록 — 에이전트가 글을 쓸 때 따르는 마크다운 지침 문서 (개인 + 팀, 기본값 표시)
alkahest skills show <name>     # 스킬 본문 하나 출력 (프롬프트에 파이프; 이름이 겹치면 --team <workspace>로 팀 사본 선택)
alkahest map overview           # 셸에서 제품 지도 질의 (MCP overview / get_screen / who_calls의 CLI 짝): 화면·리소스와 엣지 수; JSON 출력
alkahest map screen <screen>    # 화면 하나 전체 (기능, 들어오고 나가는 내비게이션, 리소스 호출, summary/PRD); --slug <project>면 로컬 대신 발행본을 읽음
alkahest map who-calls <res>    # 리소스를 호출하는 화면들 — 바꿨을 때의 영향 범위
alkahest search <q>             # 프로젝트의 노트·이슈와 내 태스크를 한 번에 검색 (MCP search 툴의 짝; --json)
alkahest tasks list             # 열린 태스크 목록, 스레드 대기 노트·미답 질문 표시, ★ = 중요 (--all, --project, --q, --standing; 쓰기는 MCP/웹)
alkahest update        # 최신 GitHub 릴리스로 업데이트 (--check: 확인만)
```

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

MCP 서버를 한 번 등록하면, 에이전트가 제품 지도를 읽고 **요약·PRD·요구사항을 직접** 작성합니다 — 키 불필요.

```bash
# Claude Code (권장): 리포에서 실행 — 폴더를 연결하고, 처음이면 서버를 사용자 스코프에 등록.
# 다음 리포에서는 `alkahest setup <project>` 만 다시 실행하면 됨
alkahest setup my-project-a1b2c3
# (같은 등록을 직접:  claude mcp add -s user alkahest -- alkahest mcp)
```

등록 하나가 모든 리포를 커버합니다: 서버는 실행된 폴더의 `.alkahest/project.json`(`setup`/`link`/`publish`가 기록)에서
프로젝트를, `alkahest login`에서 토큰을 찾습니다. 리포마다 복사할 것이 없습니다 — `.mcp.json`도, env 토큰·프로젝트도.

또는 MCP를 지원하는 다른 에이전트 설정에 직접 추가:

```json
{
  "mcpServers": {
    "alkahest": { "command": "alkahest", "args": ["mcp"] }
  }
}
```

**제공 도구:**

| 도구 | 하는 일 |
|---|---|
| `scan` | 프로젝트 제품 지도를 (재)생성 |
| `overview` | 전체 화면·리소스 목록 한눈에 |
| `get_screen` | 한 화면의 전체 구조(기능·이동·호출·소스) |
| `who_calls` | 특정 API/리소스를 부르는 화면들 (변경 영향) |
| `set_summary` | 화면에 한 줄 요약 저장 → publish 후 호스팅 뷰어 패널에 표시 |
| `set_prd` | 화면에 PRD/요구사항 마크다운 저장 → publish 후 패널에 렌더 |
| `publish` | 지도를 hosted 뷰어에 올려 공유 링크 생성 (토큰 필요, 아래 참고) |
| `comments` | 발행된 지도에 달린 댓글 목록 — 각 댓글에 코드 위치를 조인: 화면 댓글 → 소스 파일/라우트 + 화면 요소(라인 번호), 리소스 댓글 → 그 엔드포인트를 부르는 화면들(파일+라인). 피드백을 에디터 안에서 처리 가능 (토큰 필요) |
| `resolve_comment` | 처리한 댓글을 resolve(또는 reopen) (토큰 필요) |
| `add_comment` / `reply_comment` | 지도 노드에 새 댓글 작성 / 기존 댓글에 답글 (토큰 필요) |
| `promote_comment` | 댓글 여러 개를 이슈맵의 alkahest 이슈 하나로 승격(그 노드에 타겟)하고 역링크 — hosted 뷰어에 "promoted" 배지 표시 (토큰 필요) |
| `issues` | 프로젝트의 **Issue Map** 읽기 — 의존성이 1급인 그래프형 이슈 트래커. 각 이슈에 파생 상태 `done`·`actionable`(막는 미완료 이슈 없음)이 붙어 다음 할 일을 고를 수 있음 (토큰 필요) |
| `add_issue` | 사용자와 기획하며 이슈 생성 — `parent_id`로 에픽 아래 묶고, `target`으로 코드 맵에 연결(기존 노드 키, 또는 아직 없는 `/route` — 화면이 실제로 생기면 자동 수렴) (토큰 필요) |
| `update_issue` | 상태 이동(작업 완료 시 done — 진행 상황이 맵에 칠해짐)·필드 수정·삭제 (토큰 필요) |
| `link_issues` | 이슈 간 엣지 추가/제거: `blocks`(의존성)·`contains`(에픽→태스크)·`relates` (토큰 필요) |
| `map_issue` | 이슈를 이슈 맵에 올리거나 `remove` 로 내리기 — 이슈 맵은 프로젝트 이슈 풀을 보는 렌즈라 한 이슈가 여러 맵에 동시에 올라갈 수 있고, 맵에서 내려도 이슈 자체는 삭제되지 않음 (토큰 필요) |
| `list_tasks` | **내 개인 task** 읽기 — 나만 보는 사적 체크리스트. 기본 `open`, `status: all` 이면 완료 포함, `project` 로 프로젝트 태그 필터, `standing`(important / normal / backlog)으로 사용자가 둔 자리 필터 (토큰 필요) |
| `add_task` | 사용자의 **개인** task 추가 — 사적이고 홈 Tasks 밴드 + 활동 피드에 (에이전트로 표시돼) 뜬다. **프로젝트·publish 불요** — `project` 생략 시 개인 Inbox, `project`(slug) 로 태그, `tags` 로 자유 라벨; `standing: important` 는 사용자 목록 맨 위, `standing: backlog` 는 홈에서 빠진 백로그(지금 하라고 받지 않은 아이디어). 나중에 이슈로 승격 가능; 팀 공유 업무면 `add_issue`. `dedup_key` 로 재스캔 멱등성 (토큰 필요) |
| `start_work` / `stop_work` | **이 에이전트 세션이 지금 할 일·이슈를 작업 중**이라고 알린다 — 사용자와 다른 에이전트(사용자의 다른 세션, 팀원의 에이전트)가 항목에서 도구 마크가 달린 "작업 중" 칩과 한 줄 `note` 를 본다. 잠금이 아니라 존재 표시 — 거절하지 않고, 이미 붙어 있는 다른 세션들을 돌려줘서 메모로 겹치는지 판단하게 한다. 세션이 활동하는 동안 MCP 서버가 알아서 유지하고 세션이 끝나면 곧 사라진다; 항목을 완료하면 지워지고, 끝내지 않고 손을 뗄 땐 `stop_work`. `list_tasks` / `issues` 가 항목마다 `working` 목록을 싣는다 (토큰 필요) |
| `notes` | 프로젝트의 **Note Map** 읽기 — 마인드맵으로 그려지는 마크다운 노트(프로젝트 단위 slug 주소 + 손으로 그린 엣지). 추가 전에 먼저 확인: 같은 주제 노트가 있으면 새로 만들지 말고 갱신 (토큰 필요) |
| `get_note` | 노트 하나 전체 보기: 마크다운 본문·연결·백링크, 이슈/코드 링크 포함 (토큰 필요) |
| `add_note` | 지속 가치가 있는 지식을 마크다운 노트로 기록 — 결정, 컨벤션, 제약; `parent_id` 는 마인드맵 child 엣지 (토큰 필요) |
| `update_note` | 주제의 지식이 진화하면 노트를 제자리에서 수정 — 재추가 말고 갱신; `delete: true` + 한 줄 `reason` 으로 휴지통에 소프트 삭제(30일 복원 가능), `restore: true` 로 복원 (토큰 필요) |
| `link_notes` | 노트를 다른 노트·이슈(`issue:<uuid>`)·코드맵 노드(`code:s:…`/`code:r:…`)에 연결 — 모든 링크는 명시적이며 본문은 절대 파싱하지 않음 (토큰 필요) |
| `map_note` | 풀의 노트를 노트 맵에 올리거나 `remove` 로 내리기 — 노트 맵은 프로젝트 노트 풀을 보는 렌즈라 한 노트가 여러 맵에 동시에 올라갈 수 있고, 맵에서 내려도 노트 자체는 삭제되지 않음 (토큰 필요) |
| `check_version` | 설치 버전 vs 최신 GitHub 릴리스 보고 (에이전트가 `alkahest update` 안내 가능) |

에이전트는 `get_screen` / `who_calls` 로 읽고 `set_summary` / `set_prd` 로 써넣습니다. 둘 다 `map.json`에 기록되며, publish 하면 호스팅 지도가 최신을 반영합니다.

**에이전트에서 publish (선택).** `scan`·읽기·쓰기는 키가 필요 없지만, `publish`는 지도를 계정에 업로드하므로 토큰이 필요합니다. `alkahest login` 을 한 번 실행하면 브라우저가 열리고, 승인하면 이 기계의 모든 에이전트가 저장된 로그인을 씁니다(브라우저가 없는 기계라면 **[alkahest.app/home/tokens](https://www.alkahest.app/home/tokens)** 에서 토큰을 받아 `alkahest login --token alk_…`). 저장된 로그인을 쓸 수 없는 곳(CI, 공용 기계)에서는 MCP 설정에 넣으세요:

```bash
claude mcp add alkahest -s project \
  -e ALKAHEST_TOKEN=alk_xxxxx \
  -- alkahest mcp
```

```json
{
  "mcpServers": {
    "alkahest": {
      "command": "alkahest",
      "args": ["mcp"],
      "env": {
        "ALKAHEST_TOKEN": "alk_xxxxx"
      }
    }
  }
}
```

토큰만 있으면 됩니다 — CLI가 호스팅 서비스(alkahest.app)를 기본값으로 씁니다. 저장된 `alkahest login` 이 이 env를 **이기므로**, 로그인한 기계에서는 이 줄이 아무 일도 하지 않습니다(`alkahest status` 가 알려줌). 그다음 에이전트에게 *"이거 publish 해줘"* 라고만 하면 링크를 돌려줍니다.

> `ALKAHEST_API_URL`(또는 `alkahest login --api <url>`)은 CLI를 다른 백엔드 배포로 향하게 합니다.
> 백엔드는 **이 저장소에 없습니다** — MIT 범위는 스캐너·어댑터·MCP 서버입니다. 자기 Supabase
> 인스턴스를 상대로 개발하는 게 아니라면 비워두세요. 그러면 CLI가 alkahest.app 과 통신합니다.

**체크아웃 없이 쓰기 — 노트·이슈·맵.** 폴더에서 나오는 건 코드맵뿐입니다. 노트·이슈·맵은 **프로젝트 slug**로 주소를 잡으므로, 지금 폴더가 전혀 모르는 프로젝트에도 쓸 수 있고 **그 프로젝트가 발행된 적이 없어도 됩니다**:

```
notes / add_note / issues / add_issue / maps / create_map / search / …
  → project: "my-wiki-2772c2"      # list_projects 도구가 알려주는 slug
```

`alkahest setup <slug>` / `alkahest link <slug>` 가 폴더를 프로젝트에 묶습니다(`.alkahest/project.json` — publish·코드맵 불필요, `alkahest publish` 도 같은 파일을 씀). 그런 폴더 안에서는 이 파라미터가 불필요합니다. 그 밖에서는 프로젝트를 지목하세요. MCP 서버 하나를 한 프로젝트 전용(예: 개인 위키)으로 고정하려면 설정에 한 번만 넣으면 됩니다:

```json
{ "env": { "ALKAHEST_TOKEN": "alk_xxxxx", "ALKAHEST_PROJECT": "my-wiki-2772c2" } }
```

환경변수는 **최후 폴백**입니다 — 연결된 체크아웃이 항상 이기므로, 위키용으로 설정한 서버가 실제 코드 프로젝트를 가로채지 않습니다. CLI에서는 같은 주소가 `--slug <slug>` 입니다(`alkahest projects` 로 목록 확인).

## 산출물 — `.alkahest/`

```
.alkahest/
└─ map.json       # 표준 ProductMap (모든 출력의 원천)
```

`map.json`이 스캔의 유일한 산출물입니다 — `publish`가 업로드하는 것도(소스 코드는 절대 기기를 떠나지 않음), MCP 도구가 읽고 쓰는 것도 이 파일입니다. `.alkahest/` 는 `.gitignore` 에 추가하길 권장합니다.

## 증분 + 자동 갱신

`scan`은 기본 **증분**입니다 — `map.json`의 파일 해시와 비교해 바뀐 화면만 재파싱하고, 나머지는 그대로 보존합니다. `alkahest hook install`로 git hook을 걸면 커밋·머지 때마다 자동으로 갱신됩니다.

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
node dist/cli.js scan examples/sample-next   # 번들 픽스처로 시험
npm run typecheck
```

설계 단일 출처는 [`ALKAHEST.md`](./ALKAHEST.md) 입니다.

## License

MIT — [LICENSE](./LICENSE) 참조. 이 저장소 전체(스캐너·어댑터·MCP 서버)가 대상입니다.
alkahest.app 호스팅 서비스는 — 지도 뷰어를 포함해 — 별도의 비공개 코드베이스입니다.
