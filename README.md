# Pump.fun 6H Paper Sprint bot

[![make.fun bounty](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b/pumagin/u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b/pumagin/u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-24-476f775b)

Deterministic paper-trading scalp bot for the pumpfun-replay/v2 harness.
Enters very young coins with broad distinct-buyer flow, low sell pressure and
a creator who has not sold; exits on take-profit, stop-loss, trailing peak,
creator sell, flow reversal or a short time stop. One try per mint, at most
five open positions, self-contained `main.ts` (stdin/stdout JSON lines).

Dev-window local grade (process driver): net PnL -0.0708 SOL over 31 coins /
62 fills. Paper money only.
