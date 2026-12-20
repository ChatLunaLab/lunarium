# Changelog

## 0.1.2

- Fix the check-in command not being registered. The command now registers through the injected Koishi context (`ctx.command`) instead of `ctx.koishi.command`, keeps the `签到` / `checkin` / `signin` aliases, and logs an error when the command API is unavailable instead of silently returning.
