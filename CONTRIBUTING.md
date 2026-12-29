# Contributing to SandBox

Thank you for taking an interest in contributing towards SandBox's development!

SandBox began as a way to make video editing more accessible to people who don't have access to professional editing software on a PC. As the project and community continue to grow, I want its development to remain focused on editing accuracy, stability, performance, compatibility and the quality of the editing experience across both desktop and mobile devices.

Both traditional programmers and AI-assisted developers (including vibecoders) are welcome. Your development method isn't what determines the value of your contribution. What genuinely matters is your understanding of the work, the accuracy of your implementation, your honesty regarding its limitations, and your willingness to maintain and improve it.

- Official repository: <https://github.com/gitouko/SandBox>
- Official website: <https://sandbox-editor.pages.dev/>
- Official Discord server: <https://discord.gg/SsmKWc9YEn>
- Bug reports and suggestions: [GitHub Issues](https://github.com/gitouko/SandBox/issues)
- Founder and primary maintainer: [@gitouko](https://github.com/gitouko)

This guide describes the contribution process for accepted SandBox developers and the review process for changes proposed to the official project. It does not change the project's [software license](LICENSE). Community members who are not on the development team can still report issues, suggest features and make use of the rights granted by that license.

## Contents

- [Development rules](#development-rules)
- [Contribution workflow](#contribution-workflow)
- [1. Obtain approval and read the project documentation](#1-obtain-approval-and-read-the-project-documentation)
- [2. Fork the repository](#2-fork-the-repository)
- [3. Set up SandBox locally](#3-set-up-sandbox-locally)
- [4. Synchronize your fork and create a development branch](#4-synchronize-your-fork-and-create-a-development-branch)
- [5. Implement your assigned changes](#5-implement-your-assigned-changes)
- [6. Test and verify your development](#6-test-and-verify-your-development)
- [7. Commit and push your changes](#7-commit-and-push-your-changes)
- [8. Submit a pull request](#8-submit-a-pull-request)
- [9. Hand off your candidate for preview evaluation](#9-hand-off-your-candidate-for-preview-evaluation)
- [10. Respond to reviews and revisions](#10-respond-to-reviews-and-revisions)
- [11. Founder evaluation and public release](#11-founder-evaluation-and-public-release)
- [Developer submission template](#developer-submission-template)
- [Final submission checklist](#final-submission-checklist)

## Development rules

### 1. Development permission and responsibility

Before beginning work intended for the official project, discuss your proposed feature, bug fix, research or revision with me and obtain my approval. This helps prevent overlapping assignments, conflicting developments and unnecessary revisions to parts of SandBox that are already being worked on.

Keep your contribution within its approved scope. If you discover that additional changes are necessary, communicate them before expanding the scope. Significant architectural changes, major dependency changes, version changes, release controls, production configurations, and changes to the contribution rules require my approval.

Acceptance into the development team grants permission to contribute through the approved workflow. It does not grant permission to publish or deploy SandBox on my behalf.

### 2. Development honesty

Be honest about your progress, your experience, what has actually been tested, and what remains uncertain or incomplete.

Do not describe a feature as fully functional, a bug as resolved, a browser as supported, or a compatibility result as accurate unless there is sufficient evidence to support that statement. An unfinished implementation, a temporary approximation, and an untested feature must be identified as such.

If you encounter difficulties, please communicate with me or other developers. Nobody is expected to know absolutely everything, and asking questions is completely fine.

### 3. Quality over speed

I would much rather have a feature take longer to develop and function correctly than have something rushed out with issues that affect everyone's editing experience.

Prioritize:

- Correct and maintainable implementations.
- Editing, rendering, audio and video accuracy.
- Existing project compatibility, including saving, reopening, importing and undo/redo where applicable.
- Stability, resource efficiency and performance.
- Desktop and mobile accessibility, including keyboard, mouse and touch workflows.
- Appropriate regression tests and reproducible evaluation.

Do not remove functionality, weaken validation or omit failing tests merely to make a contribution appear complete. Avoid unnecessary dependencies, excessive code duplication, unrelated refactoring and hardcoded fixes that only work for one test project.

Follow the architecture, conventions and technical constraints documented in [AGENTS.md](AGENTS.md). If your proposal would require an exception, discuss it with me first.

### 4. Human-coding and AI-assisted development

Both methods are genuinely welcome. Being a vibecoder is not a reason, by itself, to reject a contribution.

However, AI-assisted development does not remove the developer's responsibility for their work. If you use an AI Agent:

- Provide it with the repository's existing documentation, latest source and approved assignment.
- Instruct it to preserve existing behavior, architecture, interfaces, tests and project compatibility outside the approved scope.
- Review the generated changes yourself and verify that the approach makes sense.
- Run the appropriate tests and inspect the results rather than treating an agent's completion report as proof.
- Disclose relevant AI assistance, uncertain implementations and unverified claims during handoff.
- Never provide an agent with private regression media, credentials, personal information, proprietary binaries or confidential resources without authorization and appropriate safeguards.

The same standards of accuracy, security and accountability apply to every contributor.

### 5. Third-party resources and licensing

SandBox's license is provided in [LICENSE](LICENSE). Do not introduce third-party code, assets, fonts, shaders, libraries or other components unless their licensing and redistribution requirements have been checked and their inclusion has been approved.

Document approved third-party usage in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), as appropriate. Include the source, license, revision or version, modifications and verification performed.

Do not upload proprietary plug-in binaries or unauthorized copies of software. Do not claim that an original, browser-compatible effect is a fully compatible implementation of a third-party plug-in unless that claim has actually been verified and is permitted. Follow the plug-in compatibility and evidence requirements in [AGENTS.md](AGENTS.md).

### 6. Privacy, security and private development resources

SandBox's local-media workflow is an important part of the project. Do not introduce tracking, uploads, additional network services or other changes that compromise that workflow without my approval.

Do not commit:

- Passwords, tokens, private keys, deployment credentials or secret environment files.
- Private project files, personal media, private test renders or the founder's regression corpus.
- Proprietary plug-in binaries, unauthorized assets or confidential documents.
- Generated build output, dependency folders, machine-specific settings or unrelated temporary files.

Use synthetic or properly authorized media for shareable tests. Report sensitive security findings privately to me through an appropriate private communication channel rather than publishing exploit details, secrets or personal data in a public issue or pull request. If a credential is accidentally exposed, notify me immediately so it can be revoked or rotated.

### 7. Documentation and communication

Document notable behavior changes, limitations, reproduction steps and technical decisions. Update affected tests and applicable technical documentation in the same contribution. User-facing Help changes must respect the existing project documentation process and receive the founder's approval.

Keep development discussions, progress updates, assignment changes and preview submissions organized in the appropriate developer channels on Discord.

## Contribution workflow

The official workflow is based on individual GitHub forks and pull requests. Newly accepted developers do not need direct write access to the official repository or access to deployment credentials.

```text
Approved assignment
        |
        v
Developer's GitHub fork + development branch
        |
        v
Local development and testing
        |
        v
Pull request targeting gitouko/SandBox:main
        |
        v
Founder reviews the candidate and CI checks
        |
        v
Founder-authorized merge into main
        |
        v
Founder-controlled preview deployment and evaluation
        |
        v
Explicit founder approval of the exact tested commit
        |
        v
Founder-controlled public release
```

| Official branch | Purpose | Contributor access |
| --- | --- | --- |
| `main` | Reviewed development integration and candidate commits | Submit pull requests; do not push or merge independently |
| `preview` | Founder-controlled hosted preview | Do not push to or target with a pull request |
| `release` | Production website | Do not push to or target with a pull request |

These are the project contribution rules, not a grant of GitHub permissions. The founder controls repository settings, deployment environments, release credentials and the official Cloudflare Pages project. A merge into `main` is authorization for a candidate to be evaluated, not authorization to release it publicly.

## 1. Obtain approval and read the project documentation

Before starting your first assignment:

1. Complete the developer onboarding process and acknowledge the contribution rules.
2. Discuss the issue, feature or area of development with me.
3. Confirm the expected behavior, intended scope and any necessary evaluation criteria.
4. Read the project documentation:

| File | Purpose |
| --- | --- |
| [README.md](README.md) | Project overview, availability and local development |
| [AGENTS.md](AGENTS.md) | Mandatory technical rules, test instructions and contributor/AI-agent guidance |
| [docs/architecture.md](docs/architecture.md) | Architecture and implementation decisions |
| [docs/status.md](docs/status.md) | Current functionality, known limitations and development status |
| [docs/roadmap.md](docs/roadmap.md) | Project objectives and planned direction |
| [docs/release.md](docs/release.md) | Owner-controlled build, preview, production and rollback procedures |

If using AI-assisted development, provide your agent with these documents and the approved assignment. The agent should understand the current implementation before proposing changes, not start over or replace unrelated working systems.

## 2. Fork the repository

1. Sign into your personal GitHub account.
2. Open the [official SandBox repository](https://github.com/gitouko/SandBox).
3. Select **Fork**.
4. Choose your own GitHub account as the fork owner.
5. Keep the repository name as `SandBox`, or use another name if necessary.
6. Select **Copy the main branch only**.
7. Select **Create fork**.

Your fork should normally be located at:

```text
https://github.com/YOUR-USERNAME/SandBox
```

Replace `YOUR-USERNAME` with your actual GitHub username throughout this guide. If you choose a different fork name, use that name in the commands instead.

Use your fork for all development pushes. Do not request access to the official deployment branches in order to submit a contribution.

## 3. Set up SandBox locally

Install Git, a suitable code editor, and the Node.js version specified in [.node-version](.node-version). At the time of writing, the repository pins Node.js 22.18.0 for its checks and requires Node.js 22.18 or newer.

Confirm your tools are available:

```bash
git --version
node --version
npm --version
```

Clone your own fork and configure the official repository as the upstream remote:

```bash
git clone https://github.com/YOUR-USERNAME/SandBox.git
cd SandBox
git remote add upstream https://github.com/gitouko/SandBox.git
git remote -v
```

Check the remote addresses carefully:

- `origin`: your own fork, where you push your changes.
- `upstream`: `https://github.com/gitouko/SandBox.git`, where you fetch the official project's updates.

If you already cloned your fork and configured the upstream remote, you do not need to repeat those steps.

Install the locked dependencies and start the development server:

```bash
npm ci
npm run dev
```

Open the address displayed by Vite. With the default ports:

- Homepage: <http://localhost:5173/>
- Editor: <http://localhost:5173/editor/>
- Help: <http://localhost:5173/help/>

Test that the unmodified editor starts and functions before making changes. Do not open the HTML file directly from your file system; use the local development server.

Your local development environment does not modify the public SandBox website. A localhost address is also not a remotely accessible preview link for the founder.

## 4. Synchronize your fork and create a development branch

Before starting a new approved assignment, make sure your working tree is clean or safely committed. Keep your fork's `main` branch synchronized with the official `main` branch:

```bash
git switch main
git fetch upstream
git merge --ff-only upstream/main
git push origin main
```

Alternatively, on GitHub, use **Sync fork** on your fork's main page, and pull the updated fork locally.

The fast-forward-only merge is intentional. If it refuses to proceed, inspect the divergence and ask for assistance if necessary. Do not reset or force-push branches to conceal conflicts or discard work.

Create a new branch for the approved assignment:

```bash
git switch -c fix/mobile-selection
```

Use a descriptive branch name. Examples:

| Branch prefix | Example |
| --- | --- |
| Feature | `feature/track-motion-controls` |
| Bug fix | `fix/mobile-selection` |
| Optimization | `optimization/timeline-rendering` |
| Documentation | `docs/mobile-editing-guide` |

Keep each branch focused on one approved task or an explicitly agreed set of closely related changes.

## 5. Implement your assigned changes

Perform your development work on the new branch, using the project's existing architecture, APIs, models, and conventions.

For example, a change to mobile timeline selection should preserve the existing desktop selection workflow, project state, modifier behavior and undo behavior. It should not independently replace unrelated timeline systems or redesign the editor.

For changes affecting video/audio processing or project import compatibility, validate the actual output, not only whether the UI exposes the intended control. Preserve saved project compatibility and report unsupported cases accurately.

Add or update relevant tests and documentation. If your change requires a new dependency, an extensive redesign, a breaking project-format change, a new network service or any deviation from the approved assignment, discuss it with me before proceeding.

If the official `main` branch receives changes that your working branch needs, fetch and merge them into your task branch:

```bash
git switch fix/mobile-selection
git fetch upstream
git merge upstream/main
```

Use your actual task branch name. Resolve any merge conflicts carefully, communicate if unsure, and rerun the relevant tests. Avoid force-pushing or discarding another developer's work.

## 6. Test and verify your development

Before submitting your work for my evaluation, run the repository's standard development checks:

```bash
npm ci
npm test
npm run check
npm run build
node tools/site/audit-dist.mjs dist
```

| Command | Purpose |
| --- | --- |
| `npm ci` | Install locked dependencies reproducibly |
| `npm test` | Run the unit test suite |
| `npm run check` | Type-check the application and tests |
| `npm run build` | Type-check and build the static site into `dist/` |
| `node tools/site/audit-dist.mjs dist` | Audit the built site |

To evaluate the built application locally:

```bash
npm run preview
```

The default built editor address is <http://localhost:4173/editor/>. If Vite reports a different port, use that port instead.

### Manual and regression testing

Exercise the functionality that you changed, plus nearby workflows likely to be affected. For a change to the editor, consider the following as relevant:

- Importing media and editing a timeline.
- Playback, seeking, undo and redo.
- Saving and reopening projects, including older projects when affected.
- Rendering and verifying the resulting picture and sound.
- Touch interaction and desktop input.
- Affected effects, parameters, keyframes, import mappings, or rendering paths.
- Startup, responsive layout, and relevant browser behavior.

Document the device, operating system, browser and version you actually tested. Distinguish genuine hardware testing from simulated viewports or automated browser input. Do not claim a browser, device or codec works based only on assumptions.

The project also provides browser and end-to-end checks documented in [AGENTS.md](AGENTS.md). Use relevant checks for your assignment. Some require extra tools or the founder's private regression media, which are deliberately not included in the public repository. If you cannot run a check, state that it was skipped and why; do not obtain, upload or distribute private test media.

Provide reproducible evidence, preferably using synthetic or otherwise authorized test media. For bug fixes, describe the original reproduction steps and the corrected behavior. For accuracy or performance claims, explain the comparison, measurement conditions and limitations.

If a test fails, investigate and disclose it. An incomplete implementation or unresolved failure belongs in a draft or a clearly marked revision request, not a claim that the candidate is ready.

## 7. Commit and push your changes

Before staging your work, review the changes:

```bash
git status --short
git diff
```

Check that your diff contains only intended changes and no private or generated files.

Stage the intended changed files. Replace the example path below with your actual file path, and repeat for other files as necessary:

```bash
git add path/to/changed-file
git diff --staged
git status --short
```

Commit your work using a descriptive message and push your task branch to your own fork:

```bash
git commit -m "Fix mobile event selection"
git push -u origin fix/mobile-selection
git rev-parse HEAD
```

Replace the example message and branch with your own. The final command prints the full commit SHA, which you will use when handing off your candidate.

Do not stage build output such as `dist/`, installed dependencies such as `node_modules/`, private regression assets under `tests/e2e/media/`, credentials or unrelated local files.

## 8. Submit a pull request

Once your development is pushed to your fork:

1. Open the [official repository's pull requests](https://github.com/gitouko/SandBox/pulls).
2. Select **New pull request**.
3. Select **compare across forks** if GitHub does not already display your fork and development branch.
4. Configure the comparison as follows.

| Field | Correct value |
| --- | --- |
| Base repository | `gitouko/SandBox` |
| Base branch | `main` |
| Head repository (head fork) | `YOUR-USERNAME/SandBox` |
| Compare branch | Your assigned development branch, such as `fix/mobile-selection` |

5. Enter a descriptive title and a summary of the approved assignment, relevant changes, testing and known limitations. Reference the relevant issue when applicable.
6. Review **Files changed** or the comparison diff to ensure nothing unrelated is included.
7. Select **Create pull request**. If the work is not ready, create a **draft pull request** and mark it ready for review only after addressing known blockers.
8. Submit the pull request URL in the appropriate development channel.

GitHub may ask the founder to approve the first or subsequent external-contributor CI runs, depending on the repository settings. Be patient and communicate if checks fail or are awaiting approval.

Pull requests must target `main`; do not open them against `preview` or `release`. Do not independently merge the pull request, alter required checks, bypass protections, or use a shared account or deployment credential.

## 9. Hand off your candidate for preview evaluation

After completing your local evaluation and submitting a pull request, post the [developer submission template](#developer-submission-template) in the developer-only `#preview-submissions` channel (or its designated equivalent).

Your handoff must identify the **exact candidate** being evaluated:

- Pull request URL.
- Development branch and full latest commit SHA from `git rev-parse HEAD`.
- Approved assignment or issue and intended release version, if one has been assigned.
- Technical summary, affected areas and any new dependencies.
- Results of automated checks and manual testing.
- Known gaps, untested platforms and incomplete functionality.
- Clear reproduction instructions and supporting evidence.

A local development build or recording is not an official SandBox preview deployment. Do not distribute an unofficial candidate as the public release. A separately hosted preview, build archive or external testing service should only be used when the founder has approved that approach. Never provide sensitive resources in a public pull request or preview link.

The founder will use your submission to determine whether the changes are appropriate for integration and hosted preview testing.

## 10. Respond to reviews and revisions

If I request changes before the pull request is merged, continue working on the same task branch. Address each review item and update your existing pull request by committing and pushing to that branch.

```bash
git switch fix/mobile-selection
# Make the requested revisions, run tests and stage the intended files.
git add path/to/changed-file
git commit -m "Address preview review feedback"
git push origin fix/mobile-selection
git rev-parse HEAD
```

Update the submission report with the new SHA, changes made and verification results. A new commit can invalidate previous test results and requires a fresh review of the affected behavior.

If the candidate was already merged into `main` and revisions are required after hosted preview testing, synchronize your fork with the latest official `main`, create a new task branch, and submit a follow-up pull request. Do not force-push the official integration or deployment branches.

Please communicate if a requested revision is unclear or a conflicting implementation is discovered. Constructive criticism is intended to improve the quality of the contribution, not to discourage anyone from contributing.

## 11. Founder evaluation and public release

The official deployment procedures are documented in [docs/release.md](docs/release.md).

The founder, not the contributor, is responsible for:

1. Reviewing the submitted code, evidence, automated checks and any unresolved review comments.
2. Authorizing an integration merge into `main` if the candidate is suitable for further evaluation.
3. Identifying the full SHA of the resulting integrated commit. It may differ from the contributor's SHA if the pull request was merged using a squash, merge commit or rebase.
4. Running **Release Control** from the official `main` branch with the `preview` operation and that exact integrated commit SHA, following the configured approval requirements.
5. Confirming the Cloudflare Pages preview deployment corresponds to the intended candidate and testing it independently at the designated preview address: <https://preview.sandbox-editor.pages.dev/>.
6. Requesting revisions, postponing the candidate, or explicitly approving it for public release.
7. Running the `go-live` operation with the same tested integrated commit SHA only after concluding the preview evaluation and following the configured production approval requirements.
8. Verifying the resulting production deployment and handling maintenance or rollback if necessary.

Under SandBox's current Release Control workflow, a preview candidate must already be present in the history of `main`. This is why a contributor's pull request must be reviewed and authorized for integration before the founder deploys the shared hosted preview.

The following stages are separate:

| Status | Meaning |
| --- | --- |
| Assignment approved | The developer may begin the agreed work |
| Submitted / awaiting review | A candidate has been proposed, but has not yet been approved |
| Revisions requested | The contributor must address the feedback and submit updated evidence |
| Approved for integration / preview | The founder considers the candidate suitable for internal evaluation |
| Approved for public release | The founder has concluded the preview evaluation and explicitly authorized the tested candidate |
| Released | The authorized candidate has been deployed to the production website |

A passing CI build, a merged pull request or a successful preview deployment does not by itself constitute public-release approval.

Under no circumstances may an accepted developer independently move official deployment branches, publish a production release, change maintenance mode, modify production secrets, bypass release protections or represent an unofficial build as the official SandBox release.

## Developer submission template

Copy the following into the designated preview-submission channel. Complete the fields honestly and provide the most useful evidence available. Never post credentials, personal information or private test materials.

```markdown
# SandBox Development Submission

**Developer:**
**Assigned feature / issue:**
**Target version (if assigned):**
**Development branch:**
**GitHub pull request:**
**Latest full commit SHA:**
**CI run link / status:**

**Development summary:**
What has been implemented, fixed or revised?

**Technical implementation:**
How does it work? Which parts of SandBox were affected?

**Automated testing:**
- npm ci: Passed / Failed / Not Run
- npm test: Passed / Failed / Not Run
- npm run check: Passed / Failed / Not Run
- npm run build: Passed / Failed / Not Run
- Site audit: Passed / Failed / Not Run
- Relevant additional checks: Passed / Failed / Not Run (describe)

**Manual testing:**
Device, OS, browser/version, real device or emulated environment;
affected workflows tested; observed results.

**Evaluation instructions:**
Step-by-step instructions to reproduce and verify the changes.

**Known issues / limitations:**
Failures, partial functionality, unverified claims or skipped tests.

**Dependencies / third-party resources:**
New or modified dependencies, sources, licensing, and approval status.

**AI-assisted development (if applicable):**
Relevant assistance and how the resulting work was independently verified.

**Supporting evidence:**
Authorized screenshots, recordings, reproducible fixtures, measurements,
or comparison results. Do not upload private regression media.

**Development status:**
Ready for review / Requires further development
```

## Final submission checklist

Before marking a contribution ready for review:

- [ ] I received approval to work on the assigned task.
- [ ] I read the applicable repository documentation and technical rules.
- [ ] My branch is based on the official `main` history and only contains intended changes.
- [ ] I reviewed the final diff and understand the implementation.
- [ ] I added or updated relevant tests and documentation.
- [ ] I ran the standard checks and reported any failures or skipped tests.
- [ ] I manually tested the affected behavior and identified untested devices or browsers.
- [ ] I verified approved third-party resources and documented their use where required.
- [ ] I did not commit credentials, private media, unauthorized assets or generated output.
- [ ] My pull request targets `gitouko/SandBox:main`.
- [ ] I submitted the full latest SHA, reproduction instructions and supporting evidence.
- [ ] I understand that integration and preview approval do not authorize public release.

---

Overall, my intention with establishing these guidelines is to make contributing towards SandBox more organized and straightforward without creating unnecessary pressure for those involved. I'd much rather see someone communicate an issue honestly and take the time to resolve it than rush something out that could affect other people's editing experiences.

I genuinely appreciate everyone who's willing to dedicate some of their own time towards helping SandBox grow. Thank you for contributing towards the project!

— SandBox Founder, @gitouko
