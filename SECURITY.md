# Security policy

## Supported versions

Security fixes are applied to the **default branch** (`main` or the repository’s primary development branch). There are no separate long-term support (LTS) release lines at this time. Use the latest commit or tagged release when deploying.

## Reporting a vulnerability

**Please do not file a public GitHub issue** for undisclosed security vulnerabilities (for example, authentication bypasses, remote code execution, or unsafe deserialization).

Instead:

1. **Open a GitHub Security Advisory** (preferred if the repository has [Private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability) enabled), or  
2. **Email or message the maintainers** privately if a contact address is published on the organization or maintainer profile.

Include as much of the following as you can:

- Description of the issue and its impact
- Steps to reproduce, or proof-of-concept, if safe to share
- Affected component (`server/`, `client/`, build tooling, etc.)
- Versions (Node.js, OS, commit SHA or release tag)

## What to expect

- Maintainers will acknowledge receipt as soon as practical.
- We will work on a fix and coordinate disclosure; please allow reasonable time before public disclosure.
- Credit in release notes or advisories can be discussed when reporting.

## Scope notes

This project is intended for **self-hosted** use alongside LM Studio. Threat models that assume a hostile network should use **`API_KEY`**, **`REQUIRE_API_KEY_FOR_READS`**, TLS in front of the service, and firewall rules as described in [docs/api.md](docs/api.md) and [docs/configuration.md](docs/configuration.md).

Reports about **LM Studio** or **`lms`** themselves should be directed to [LM Studio](https://lmstudio.ai/) or their official channels.
