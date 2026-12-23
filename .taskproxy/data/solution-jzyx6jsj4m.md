---
id: "jzyx6jsj4m"
type: "solution"
name: "Work without the features browsers keep for https"
tags:
  - "status:in-review"
  - "problem:the-studio-fails-to-open-over-plain-http"
order: "M"
created: "2026-12-23T01:40:00Z"
updated: "2026-12-23T01:40:00Z"
---

## Summary

The studio makes its project ids another way when the page isn't secure. Web UI's copy buttons fall back to copying a selection. Browsers only make MP4 videos on secure pages, so export says that and offers PNG frames.

## Testing

Open the studio by this computer's address over http. It should open and save with no error, and a copy button should copy once the updated Web UI files are served.
