"""Descărcare HTTP pentru URL-uri primite de la utilizator, fără acces la rețele interne (SSRF).

Reguli: doar http/https; hostul trebuie să rezolve exclusiv la IP-uri publice; redirect-urile se urmează manual,
cu aceeași verificare la fiecare pas; răspunsul are o limită de mărime.

Limită cunoscută: între verificarea DNS și conexiune, un atacator care controlează DNS-ul ar putea schimba IP-ul
(DNS rebinding). Pentru un demo cu link protejat prin token e acceptabil; în producție se fixează IP-ul verificat
în conexiune sau se folosește un proxy de ieșire.
"""

from __future__ import annotations

import ipaddress
import socket
from dataclasses import dataclass
from urllib.parse import urljoin, urlsplit

import httpx

USER_AGENT = "Mozilla/5.0 (compatible; VideoGen/0.1; +https://github.com/)"
MAX_REDIRECTS = 5
TIMEOUT = httpx.Timeout(20.0, connect=10.0)

# Coduri prin care magazinele refuză programele (anti-bot, limită de cereri). Nu încercăm să le ocolim.
BLOCKED_STATUSES = {401, 403, 429, 503}
BLOCKED_MESSAGE = (
    "Magazinul nu ne lasă să citim pagina automat (protecție anti-bot). "
    "Încarcă pozele produsului sau folosește butonul „Fă reclamă” din browser."
)


class FetchError(Exception):
    """Eroare cu mesaj care poate fi arătat utilizatorului."""


@dataclass
class FetchResult:
    url: str
    status: int
    content_type: str
    content: bytes


def check_public_url(url: str) -> None:
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https"):
        raise FetchError("Linkul trebuie să înceapă cu http:// sau https://")
    if not parts.hostname:
        raise FetchError("Link invalid")
    try:
        infos = socket.getaddrinfo(parts.hostname, parts.port or (443 if parts.scheme == "https" else 80))
    except socket.gaierror as e:
        raise FetchError(f"Domeniul {parts.hostname} nu există") from e
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if not ip.is_global:
            raise FetchError("Linkul trimite spre o adresă internă; refuzat")


def fetch(url: str, max_bytes: int = 15 * 1024 * 1024, accept: str = "*/*") -> FetchResult:
    headers = {"User-Agent": USER_AGENT, "Accept": accept, "Accept-Language": "ro-RO,ro;q=0.9,en;q=0.7"}
    with httpx.Client(timeout=TIMEOUT, follow_redirects=False, headers=headers) as client:
        for _ in range(MAX_REDIRECTS + 1):
            check_public_url(url)
            with client.stream("GET", url) as response:
                if response.is_redirect:
                    url = urljoin(url, response.headers.get("location", ""))
                    continue
                if response.status_code in BLOCKED_STATUSES:
                    raise FetchError(BLOCKED_MESSAGE)
                if response.status_code >= 400:
                    raise FetchError(f"Pagina a răspuns cu eroarea {response.status_code}")
                chunks, size = [], 0
                for chunk in response.iter_bytes():
                    size += len(chunk)
                    if size > max_bytes:
                        raise FetchError("Fișierul e prea mare")
                    chunks.append(chunk)
                return FetchResult(
                    url=str(response.url),
                    status=response.status_code,
                    content_type=response.headers.get("content-type", ""),
                    content=b"".join(chunks),
                )
    raise FetchError("Prea multe redirect-uri")
