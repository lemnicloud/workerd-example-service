# Security policy

## Reporting a vulnerability

Report vulnerabilities privately through GitHub's private vulnerability reporting: open the [Security tab](https://github.com/lemnicloud/workerd-example-service/security) of this repository and choose **Report a vulnerability**. Do not open a public issue, pull request or discussion for a suspected vulnerability.

Include the affected version or commit, what the issue allows, and steps to reproduce it if you can.

We will acknowledge the report and keep you informed while we work on a fix. Please give us reasonable time to release a fix before disclosing the issue publicly. There is no bug bounty program.

## Scope

This policy covers the code in this repository. The example is a test fixture with no authentication, so its open endpoints are intentional and not a vulnerability on their own.

Report vulnerabilities in workerd or Wrangler to Cloudflare as described in [workerd's security policy](https://github.com/cloudflare/workerd/security/policy), and vulnerabilities in the angelbase `workerd` runtime to the [runtimes](https://github.com/lemnicloud/runtimes) repository.
