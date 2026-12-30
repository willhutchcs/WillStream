package com.willstream.tv

import android.net.Uri

object LocalAdBlocker {

    private val BLOCKED_DOMAINS = setOf(
        "doubleclick.net",
        "googlesyndication.com",
        "googleadservices.com",
        "googletagservices.com",
        "googletagmanager.com",
        "google-analytics.com",
        "imasdk.googleapis.com",
        "adnxs.com",
        "adsrvr.org",
        "adform.net",
        "adcolony.com",
        "adsterra.com",
        "adsterratech.com",
        "admaven.com",
        "ad-maven.com",
        "popads.net",
        "popcash.net",
        "propellerads.com",
        "propellerclick.com",
        "acscdn.com",
        "adsco.re",
        "czernik.org",
        "tallytrivial.com",
        "xadsmart.com",
        "livenswhacked.com",
        "scatteramarth.com",
        "mohabatsquints.com",
        "visariomedia.com",
        "zjdzkzkt.com",
        "nqvitcrts.com",
        "d13k7prax1yi04.cloudfront.net",
        "yamaexchange.com",
        "onclickalgo.com",
        "onclkds.com",
        "exoclick.com",
        "exosrv.com",
        "juicyads.com",
        "trafficjunky.net",
        "trafficstars.com",
        "hilltopads.net",
        "pubfuture.com",
        "mgid.com",
        "taboola.com",
        "outbrain.com",
        "criteo.com",
        "criteo.net",
        "rubiconproject.com",
        "pubmatic.com",
        "openx.net",
        "casalemedia.com",
        "smartadserver.com",
        "sharethrough.com",
        "33across.com",
        "quantserve.com",
        "scorecardresearch.com",
        "hotjar.com",
        "mouseflow.com",
        "clarity.ms",
        "mc.yandex.ru",
        "histats.com",
        "amung.us",
        "whos.amung.us",
        "tsyndicate.com",
        "realsrv.com",
        "adtng.com",
        "pushame.com",
        "richpush.co",
        "notifpush.com",
        "monetag.com",
        "clickadu.com",
        "clickaine.com",
        "galaksion.com",
        "evadav.com",
        "bidvertiser.com",
        "revcontent.com",
        "teads.tv",
        "zedo.com",
        "serving-sys.com",
        "amazon-adsystem.com",
        "fwmrm.net",
        "innovid.com",
        "spotxchange.com",
        "springserve.com",
        "lkqd.net",
        "doubleverify.com",
        "moatads.com",
        "plugrush.com",
        "pushub.net",
        "alwingulla.com",
        "highperformanceformat.com",
        "effectivegatecpm.com",
        "profitabledisplaynetwork.com",
        "reklamstore.com",
        "adskeeper.com",
        "a-ads.com",
        "coinzilla.com",
        "bitmedia.io",
        "kadam.net",
        "ero-advertising.com",
        "bebi.com",
        "adroll.com",
        "chaturbate.com",
        "bongacams.com",
        "stripchat.com",
        "livejasmin.com"
    )

    private val BLOCKED_SUBSTRINGS = listOf(
        "popunder",
        "popads",
        "/vast.xml",
        "/vpaid",
        "/ima3.js",
        "/pagead/",
        "/adsid/",
        "prebid",
        "/adserver/",
        "/ad-banner",
        "/banners/"
    )

    fun matchesDomain(host: String, domain: String): Boolean {
        val h = host.trim().lowercase()
        val d = domain.trim().lowercase()
        if (h.isEmpty() || d.isEmpty()) return false
        return h == d || h.endsWith(".$d")
    }

    fun isSameSiteFamily(hostA: String, hostB: String): Boolean {
        if (hostA.isBlank() || hostB.isBlank()) return false
        return matchesDomain(hostA, hostB) || matchesDomain(hostB, hostA)
    }

    fun isBlocked(rawUrl: String): Boolean {
        if (rawUrl.isBlank()) return false
        val uri = try {
            Uri.parse(rawUrl)
        } catch (_: Exception) {
            return false
        }
        val host = uri.host?.lowercase()?.trim() ?: return false
        if (host == "localhost" || host == "127.0.0.1") return false

        var cursor = host
        while (true) {
            if (BLOCKED_DOMAINS.contains(cursor)) return true
            val dot = cursor.indexOf('.')
            if (dot < 0) break
            cursor = cursor.substring(dot + 1)
        }

        val lower = rawUrl.lowercase()
        return BLOCKED_SUBSTRINGS.any { lower.contains(it) }
    }
}
