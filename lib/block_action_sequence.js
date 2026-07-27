// One monotonic block-action sequence per bot, shared by every packet that
// carries a `sequence` field: player_block_placement, use_item and block_dig.
//
// Why it must be a single shared counter (1.19+ / protocol 759 onwards):
//
//   Vanilla's ClientPacketListener keeps ONE `sequenceNumber` per connection and
//   increments it for each of those actions. The server echoes the value back in
//   `block_changed_ack`, and both the vanilla client and prediction anticheats
//   use it to retire the block change they optimistically applied.
//
//   Grim's CompensatedWorld.stopPredicting() pulls the id out of whichever
//   packet it saw (block placement, use item OR player digging) and then, in
//   handlePredictionConfirmation(), applies every stored prediction whose id is
//   `<= prediction`. So the ids form a single ordered stream. Two independent
//   counters (or a hardcoded 0) break that ordering: a dig sending `0` can
//   retire — or permanently strand — a placement prediction, leaving Grim's
//   compensated world disagreeing with the real world for that block.
//
//   The observed failure: a printer bot digs a carpet to replace its colour and
//   the dig goes out with `sequence: 0`. The block change is never confirmed
//   coherently, so Grim keeps a stale carpet at that cell while the server has
//   air. The bot then falls the carpet's 0.0625 to the real floor every tick,
//   Grim predicts "standing still" and sets it back -> an endless
//   `Simulation .0625` / setback loop that only stops when the bot leaves.
//
// Idempotent: the first plugin to run installs the counter; the rest reuse it.
// Starts at 1 because 0 is the "unset" value the anticheat cannot distinguish
// from a client that never tracked sequences at all.

function ensureBlockActionSequence (bot) {
  if (typeof bot._nextBlockActionSequence !== 'function') {
    let sequence = 0
    bot._nextBlockActionSequence = () => {
      sequence += 1
      return sequence
    }
    bot._resetBlockActionSequence = () => { sequence = 0 }

    // A cross-dimension change restarts the stream. Vanilla's sequence lives on
    // the connection, but Grim's BadPacketsH explicitly resets its own
    // `lastSequence` to 0 on a world change (PacketPlayerRespawn -> onWorldChange),
    // so a client that keeps counting would send `lastSequence + N` where Grim
    // expects 1 and get every block action cancelled until the numbers realign.
    // `login` covers the initial join and a server transfer.
    let lastDimension = null
    const resetOnDimensionChange = () => {
      const dimension = bot.game?.dimension ?? null
      if (dimension !== lastDimension) {
        lastDimension = dimension
        bot._resetBlockActionSequence()
      }
    }
    bot._client?.on('login', () => {
      lastDimension = bot.game?.dimension ?? null
      bot._resetBlockActionSequence()
    })
    bot._client?.on('respawn', resetOnDimensionChange)
  }
  // Backwards-compatible alias: `_nextPlaceSequence` predates this module and
  // is referenced by generic_place. Kept pointing at the same counter so both
  // names can never drift into two separate streams.
  if (bot._nextPlaceSequence !== bot._nextBlockActionSequence) {
    bot._nextPlaceSequence = bot._nextBlockActionSequence
  }
  return bot._nextBlockActionSequence
}

module.exports = { ensureBlockActionSequence }
