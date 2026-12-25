# Release signing setup

The `v2.1.2` release was built without platform certificates. Windows packages are unsigned;
macOS apps have an ad-hoc signature and are not notarized. Future tagged releases stop before
building unless Windows Authenticode and Apple signing/notarization credentials are configured.

Add these under **Repository Settings → Secrets and variables → Actions**. Do not put certificate
files or passwords in the repository, issue tracker, or chat.

## Windows Authenticode

Create or obtain a Windows code-signing certificate and export it as a password-protected `.pfx`.
Add these repository secrets:

| Secret | Value |
| --- | --- |
| `WINDOWS_CERTIFICATE` | Base64 encoding of the `.pfx` file, without line breaks |
| `WINDOWS_CERTIFICATE_PASSWORD` | The `.pfx` export password |

The Windows release job imports the certificate into its temporary runner store, passes its
thumbprint to Tauri, and verifies the signatures on both installers. The signing certificate is
not retained by the runner after the job. The optional Actions variable `WINDOWS_TIMESTAMP_URL`
sets the certificate provider's timestamp service; if omitted, the workflow uses
`http://timestamp.digicert.com`.

On macOS, create the base64 value without printing the certificate contents into a shared log.
For the Windows `.pfx` file:

```bash
base64 -i certificate.pfx | tr -d '\n'
```

Copy the command's output directly into the `WINDOWS_CERTIFICATE` secret field.

## Apple Developer ID and notarization

Use an Apple Developer ID Application `.p12` certificate, its export password, an Apple ID,
an app-specific password, and the Team ID. Add these repository secrets:

| Secret | Value |
| --- | --- |
| `APPLE_CERTIFICATE` | Base64 encoding of the `.p12` certificate |
| `APPLE_CERTIFICATE_PASSWORD` | The `.p12` export password |
| `APPLE_SIGNING_IDENTITY` | The full `Developer ID Application: Name (TEAMID)` identity |
| `APPLE_ID` | Apple ID email address |
| `APPLE_PASSWORD` | Apple app-specific password |
| `APPLE_TEAM_ID` | Apple Developer Team ID |

Generate the `.p12` secret value with the same command, using the certificate file name:

```bash
base64 -i certificate.p12 | tr -d '\n'
```

Both Apple Silicon and Intel DMGs are signed and submitted to Apple for notarization by the
release workflow. The updater signing key is separate; `TAURI_SIGNING_PRIVATE_KEY` and its
password sign in-app update bundles and should remain configured.

## Release behavior

- A tag build fails early if any required platform signing secret is missing or incomplete.
- A manual workflow run from a branch can still build unsigned packages for development and
  launch smoke checks.
- Windows SmartScreen may continue to show a warning until the signing certificate and released
  files establish reputation with Microsoft.
- The already-published `v2.1.2` files are not retroactively signed. Publish a later patch release
  after adding the secrets to distribute signed and notarized packages.
