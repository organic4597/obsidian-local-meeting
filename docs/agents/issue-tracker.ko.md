# 이슈 트래커: GitHub

> English version: [`issue-tracker.md`](./issue-tracker.md)

이 리포지토리(`organic4597/obsidian-local-meeting`)의 이슈와 스펙은 GitHub Issues로 관리합니다. 모든 작업에 `gh` CLI를 사용합니다.

## 기본 규칙

- **이슈 생성**: `gh issue create --title "..." --body "..."`. 여러 줄 본문은 heredoc을 사용합니다.
- **이슈 조회**: `gh issue view <number> --json number,title,body,labels,comments`.
- **이슈 목록 조회**: `gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'` (필요한 `--label`, `--state` 필터 추가).
- **하위 이슈(Sub-issue) 연결**: `gh issue create --parent <parent> ...` 또는 생성 후 `gh issue edit <parent> --add-sub-issue <child>` (`gh` 2.94+). 구버전 `gh`에서는 `gh api --method POST repos/<owner>/<repo>/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>` 사용(아래 **선행/차단 관계**와 같이 숫자 database ID 필요). Sub-issue 기능을 쓸 수 없으면 하위 이슈 본문 상단에 `Part of #<parent>`를 기재합니다.
- **선행/차단 관계(Blocking)**: GitHub의 **네이티브 이슈 의존성**을 표준으로 사용합니다. `gh issue create --blocked-by <n>,<n> ...` 또는 `gh issue edit <child> --add-blocked-by <blocker>` (`gh` 2.94+)로 연결합니다. 구버전 `gh`에서는 `gh api --method POST repos/<owner>/<repo>/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`를 사용하며, `<blocker-db-id>`는 `#number`나 `node_id`가 아닌 숫자 **database id**(`gh api repos/<owner>/<repo>/issues/<n> --jq .id`)입니다. 의존성 기능을 쓸 수 없으면 하위 이슈 본문 상단에 `Blocked by: #<n>, #<n>`을 기재합니다. 모든 차단 이슈가 닫히면 착수 가능합니다.
- **열린 차단 이슈 수 확인**: `gh api repos/<owner>/<repo>/issues/<n> --jq .issue_dependencies_summary.blocked_by` (열린 차단 이슈만 집계, 0이면 착수 가능). `gh issue view <n> --json blockedBy`는 닫힌 항목도 포함하므로 `--jq '[.blockedBy.nodes[] | select(.state == "OPEN")] | length'`로 필터링합니다.
- **댓글 작성**: `gh issue comment <number> --body "..."`
- **라벨 추가 / 제거**: `gh issue edit <number> --add-label "..."` / `--remove-label "..."`
- **이슈 닫기**: `gh issue comment <number> --body "..."`로 사유를 먼저 남긴 뒤 `gh issue close <number>`를 실행합니다. (이미 닫힌 이슈에서는 `gh issue close --comment`가 댓글을 누락하고 0을 반환할 수 있습니다.)

리포지토리는 `git remote -v`에서 추론하며, 클론 내부에서 실행하면 `gh`가 자동으로 인식합니다.

이슈는 반드시 사용자 본인의 리포지토리에만 생성합니다. `mattpocock/skills`에는 절대 생성하지 않습니다. 포크 저장소에서는 `gh`가 상위(upstream) 저장소를 기본값으로 잡을 수 있으므로, 세션의 첫 `gh issue create` 전에 `gh repo view --json nameWithOwner`로 대상을 확인합니다.

## PR을 트리아지 대상으로 포함할지 여부

**PRs as a request surface: no.** _(외부 PR을 기능 요청 트리아지 대기열에 포함하려면 `yes`로 변경하세요. `/triage`가 이 플래그를 읽습니다.)_

`yes`로 설정한 경우 PR도 이슈와 동일한 라벨·상태 머신을 따르며 `gh pr` 명령을 사용합니다:

- **PR 조회**: `gh pr view <number>`, 이어서 `gh pr view <number> --comments` (비대화형 환경에서 `--comments`는 본문 없이 댓글만 출력), 변경 내용은 `gh pr diff <number>`.
- **외부 PR 목록**: `gh api --paginate 'repos/{owner}/{repo}/pulls?state=open' --jq '.[] | select(.author_association | IN("OWNER","MEMBER","COLLABORATOR") | not) | {number, title, author: .user.login, author_association, labels: [.labels[].name]}'`.
- **댓글 / 라벨 / 닫기**: `gh pr comment`, `gh pr edit --add-label`/`--remove-label`, `gh pr close`.

GitHub은 이슈와 PR이 같은 번호 공간을 공유하므로 `#42`는 `gh pr view 42`로 먼저 확인하고 실패 시 `gh issue view 42`로 폴백합니다.

## 스킬에서 "이슈 트래커에 게시(publish to the issue tracker)"를 요청할 때

GitHub 이슈를 생성합니다.

## 스킬에서 "관련 티켓 조회(fetch the relevant ticket)"를 요청할 때

위 **이슈 조회** 규칙에 따라 조회합니다.

## Wayfinding 작업 (`/wayfinder`)

**맵(map)** 은 단일 이슈이며, 각 티켓은 **하위 이슈(child)** 로 연결됩니다.

- **맵**: `wayfinder:map` 라벨이 붙은 단일 이슈에 Notes / Decisions-so-far / Fog 본문을 보관합니다. (`gh issue create --label wayfinder:map`)
- **하위 티켓**: 맵의 GitHub sub-issue로 연결합니다(위 **하위 이슈 연결** 참고). Sub-issue 미지원 시 맵 본문 체크리스트에 추가하고 하위 티켓 상단에 `Part of #<map>`을 기재합니다. 라벨은 `wayfinder:<type>` (`research`/`prototype`/`grilling`/`task`)을 사용하며, 작업 착수 시 담당자를 할당합니다.
- **차단 관계**: 위 **선행/차단 관계(Blocking)** 규칙을 따릅니다.
- **프론티어 조회**: 담당자가 없고 열린 차단 이슈가 없는 맵의 열린 하위 이슈를 맵 순서대로 조회해 첫 번째 항목을 선택합니다: `gh api --paginate repos/{owner}/{repo}/issues/<map>/sub_issues --jq '.[] | select(.state == "open" and (.assignees | length) == 0 and .issue_dependencies_summary.blocked_by == 0) | "#\(.number) \(.title)"'`. Sub-issue 미지원 시 맵의 체크리스트에서 담당자나 열린 `Blocked by` 항목이 없는 이슈를 고릅니다.
- **작업 선점(Claim)**: 세션의 첫 쓰기 작업으로 `gh issue edit <n> --add-assignee @me`를 실행합니다.
- **해결(Resolve)**: `gh issue comment <n> --body "<answer>"` 후 `gh issue close <n>`을 실행하고, 맵의 `Decisions-so-far`에 요약과 링크를 추가합니다.
