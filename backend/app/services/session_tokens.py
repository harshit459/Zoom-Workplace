"""Deterministic derivation of join credentials, used to make join retries idempotent.

Why deterministic derivation
----------------------------
A successful join rotates the participant's credentials (rejoin token ``Y`` and participant token
``P``). If the response is lost, the client retries with the *same* proof and the *same*
``join_attempt_id``. To guarantee that the retry returns the identical ``Y``/``P`` (and never
rotates a second time, which would invalidate the result of a request that is still in flight),
both values are derived instead of stored::

    Y = HMAC(SESSION_TOKEN_SECRET, "rejoin|v1|"      + participant_id | generation | kind | proof | attempt)
    P = HMAC(SESSION_TOKEN_SECRET, "participant|v1|" + participant_id | generation | kind | proof | attempt)

The database stores only ``sha256(pepper + Y)``, ``sha256(pepper + P)`` and
``join_replay_hash = sha256(pepper + "replay|" + kind | proof | attempt)``. ``proof`` is the secret
the client presented (rejoin token, host secret, or its tab-scoped initial join secret), so
without it the derived values cannot be recomputed, even with database access.

Secret rotation and the replay window
-------------------------------------
``SESSION_TOKEN_SECRET`` is only needed to *recompute* a result during the replay window
(``JOIN_REPLAY_WINDOW_SECONDS``, default 60 s). Normal verification compares hashes only. Rotating
the secret therefore never invalidates issued credentials; it only makes retries of joins that
completed within the last replay window fail with 409, after which the client starts a fresh
participant session. Every backend instance must use the same secret, otherwise a retry that
lands on another instance fails the same way. Compare the startup log fingerprint across
instances to confirm this.
"""

import base64
import hashlib
import hmac
from typing import Literal

ProofKind = Literal["rejoin", "host", "initial"]


def _derive(secret: str, label: str, participant_id: str, generation: int, kind: ProofKind,
            proof: str, attempt_id: str) -> str:
    message = "|".join([label, participant_id, str(generation), kind, proof, attempt_id])
    digest = hmac.new(secret.encode("utf-8"), message.encode("utf-8"), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def derive_join_credentials(
    secret: str,
    participant_id: str,
    generation: int,
    kind: ProofKind,
    proof: str,
    attempt_id: str,
) -> tuple[str, str]:
    """Return (rejoin_token, participant_token) for one join result. Never log the inputs."""
    rejoin = _derive(secret, "rejoin|v1", participant_id, generation, kind, proof, attempt_id)
    participant = _derive(secret, "participant|v1", participant_id, generation, kind, proof, attempt_id)
    return rejoin, participant


def replay_material(kind: ProofKind, proof: str, attempt_id: str) -> str:
    """Input for join_replay_hash (hash it with the server pepper before storing)."""
    return f"replay|{kind}|{proof}|{attempt_id}"
