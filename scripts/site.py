#!/usr/bin/env python3
"""shaihealth.app discoverability (GEO/AEO plan, Shine 2026-12-03: "you do your part and complete").

Writes the feature pages and FAQ in public/, plus robots.txt and sitemap.xml, and puts canonical, Open Graph and
structured data into the home page (public/share.html, served at /). Every claim here is one the home page already makes
about the shipped app; change the app's facts there and here together. Run: python3 scripts/site.py
"""
import html, json, os, re

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public")
SITE = "https://shaihealth.app"
STORE = "https://apps.apple.com/app/id6807508071"
ICON = f"{SITE}/img/shai-icon.png"
SHARE_IMG = f"{SITE}/img/shai-share.jpg"  # 1200x630, home page link previews (Meta ads, iMessage)

home = open(os.path.join(ROOT, "share.html"), encoding="utf-8").read()
CSS = re.search(r"<style>(.*?)</style>", home, re.S).group(1)
CSS += """
.doc{max-width:760px;margin:0 auto;padding:56px 0 24px}
.doc h1{font-size:clamp(32px,5vw,46px);line-height:1.12;margin:10px 0 16px;text-wrap:balance}
.doc .answer{font-size:20px;color:var(--text);margin:0 0 28px}
.doc h2{font-size:clamp(22px,3.2vw,28px);margin:40px 0 10px}
.doc p,.doc li{color:var(--soft)}
.doc li{margin:6px 0}
.doc .note{border:1px solid var(--line);background:var(--card);border-radius:14px;padding:14px 18px;font-size:15px}
.doc details{border-top:1px solid var(--line);padding:16px 0}
.doc summary{cursor:pointer;color:var(--text);font-weight:700;font-size:18px}
.doc details p{margin:10px 0 0}
.more{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin:40px 0 0}
.more a{display:block;border:1px solid var(--line);background:var(--card);border-radius:14px;padding:14px 16px;color:var(--text);font-weight:600}
.more a span{display:block;color:var(--soft);font-weight:400;font-size:14px;margin-top:4px}
"""

APP_LD = {
    "@context": "https://schema.org", "@type": "SoftwareApplication", "name": "SHAI Health",
    "applicationCategory": "HealthApplication", "operatingSystem": "iOS 17 or later; watchOS",
    "description": "SHAI reads your food, movement, workouts, sleep and blood pressure together, with Aura, a voice companion who knows your day.",
    "url": SITE, "downloadUrl": STORE, "image": ICON,
    "offers": [
        {"@type": "Offer", "name": "Free", "price": "0", "priceCurrency": "USD"},
        {"@type": "Offer", "name": "SHAI Pro monthly", "price": "9.99", "priceCurrency": "USD"},
        {"@type": "Offer", "name": "SHAI Pro yearly", "price": "59.99", "priceCurrency": "USD"},
    ],
    "featureList": ["Meal photo calorie and macro estimates", "Nutrition label reading, barcode scan, search and voice logging",
                    "Daily food budget from Apple Health", "Apple Watch heart rate zone workouts",
                    "Snore tracking with morning summary", "Blood pressure from Apple Health or a Bluetooth cuff",
                    "Apple Watch walk reminder", "Aura voice companion"],
}
ORG_LD = {"@context": "https://schema.org", "@type": "Organization", "name": "SHAI Health", "url": SITE, "logo": ICON,
          "contactPoint": {"@type": "ContactPoint", "contactType": "customer support", "url": f"{SITE}/support"}}

# (slug, nav label, title, description, h1, answer-first sentence, sections, faq)
PAGES = [
    ("ai-wellness-app", "AI wellness app",
     "SHAI Health: an AI wellness app for food, movement and sleep",
     "What SHAI Health does and who it is for: an iPhone and Apple Watch app that reads your food, workouts and sleep together, with Aura, a voice companion.",
     "An AI wellness app that reads your whole day",
     "SHAI Health is an iPhone and Apple Watch app that brings your meals, steps, workouts, sleep and snoring into one picture of today, and tells you the one thing worth doing next.",
     [("Who it is for", ["People who want one app instead of separate calorie, workout and sleep trackers.",
                         "Home cooks: meal photos are read for real home cooking across 52 cuisines, from tacos and ramen to jollof rice and dosa.",
                         "Apple Watch owners who want workouts to count toward the day's food budget."]),
      ("What the AI does", ["Estimates calories and macros from a photo of your plate, then lets you check the portions.",
                            "Builds a daily food budget from your recent weeks in Apple Health, with workout days and regular days budgeted separately.",
                            "Picks one useful next step from everything SHAI sees, instead of a wall of numbers.",
                            "Aura answers questions about your day by voice or text, and logs a meal when you say what you ate."]),
      ("What it is not", ["SHAI is not a medical device and Aura is not a clinician. Neither diagnoses conditions or advises on medicines; for that, ask your doctor or pharmacist."])],
     []),
    ("food-tracking", "Food tracking",
     "Photo food logging, label reading and voice logging | SHAI Health",
     "Log meals in SHAI Health from a photo, a nutrition label, a barcode, a search, your voice with Aura, or a past meal. Calories and macros are estimates you can check.",
     "Log a meal the way you ate it",
     "In SHAI you can log food from a meal photo, a nutrition label, a barcode, a search, your voice, or by repeating a past meal, and the calories and macros are shown as estimates you check.",
     [("From a photo", ["Take a photo of your plate and SHAI estimates calories and macros, then you check the portions.",
                        "The whole dish and its ingredients are read separately, and SHAI shows where they differ instead of hiding it.",
                        "A photo keeps its own time, so a late log still lands at the right meal.",
                        "Meal photos pass through our server for analysis and are never stored there."]),
      ("Every other way, too", ["Read a nutrition label, scan a barcode, or search for a food.",
                                "Say it out loud to Aura: \"Log two eggs and toast\". She proposes the meal and you confirm it.",
                                "Repeat a past meal, and use familiar portions like bowls, cups, pieces and ladles instead of grams."]),
      ("Free and Pro", ["Free includes manual logging, quick add, food search and barcode, with calories and macros.",
                        "SHAI Pro adds meal photo, nutrition label and AI food analysis. It is $9.99 a month or $59.99 a year in the US, with a one-week free trial."])],
     []),
    ("food-fitness-sleep", "Food, fitness and sleep",
     "One app for food, fitness and sleep together | SHAI Health",
     "SHAI Health connects what you eat, how you move and how you sleep, so each one informs the others: workouts change your food budget, and dinner timing shows up next to your nights.",
     "Food, fitness and sleep, read together",
     "SHAI connects the three: your workouts change today's food budget, your sleep and training shape Recovery, and your dinner times are shown next to how you slept.",
     [("How they connect in SHAI", ["Workouts recorded on Apple Watch feed today's food budget.",
                                    "Recovery shows how rested your body looks, from heart rate, sleep and recent training.",
                                    "Dinner and sleep: how often dinner was close to bedtime, and your usual meal times, week by week.",
                                    "One next step a day, chosen from food, movement, sleep and recovery together."]),
      ("Your day at a glance", ["Food left today, drawn as a jar that empties as you eat.",
                                "Steps and activity drawn as a mountain you climb through the day.",
                                "A tap for water, your weight, and a quick check-in on how you feel.",
                                "A diagnostics screen shows exactly which Health readings produced your number."])],
     []),
    ("apple-watch", "Apple Watch",
     "Apple Watch workouts and heart rate zones | SHAI Health",
     "SHAI Health on Apple Watch: record workouts with your heart rate zone filling the screen, with splits, timers and strength sessions, all feeding today's food budget.",
     "Your heart rate zone, at a glance",
     "SHAI's Apple Watch app records workouts with the whole screen in the colour of your heart rate zone, and every workout feeds today's food budget on your iPhone.",
     [("On the watch", ["Five heart rate zones, shown as the colour of the whole screen, so effort reads from across the room.",
                        "Splits, timers and strength sessions."]),
      ("On the iPhone", ["Workouts feed today's food budget, with workout days budgeted separately from regular days.",
                         "Recovery uses heart rate, sleep and recent training."]),
      ("Requirements", ["An iPhone with iOS 17 or later and a paired Apple Watch. SHAI reads your activity and sleep from Apple Health with your permission."])],
     []),
    ("sleep-tracking", "Sleep and snoring",
     "Sleep and snore tracking on iPhone | SHAI Health",
     "Track your snoring with SHAI Health: leave your iPhone charging by the bed, and in the morning see snore-like minutes per hour, when they happened, and short clips to review.",
     "Know how you slept, and how you snored",
     "Leave your iPhone charging by the bed and tap Start the night; in the morning SHAI shows usable recording time, snore-like minutes per hour, and when in the night they happened.",
     [("The morning summary", ["Usable recording time, snore-like minutes per hour, and when in the night they happened.",
                               "Play short clips, delete them, or mark a sound as a partner, a pet or background noise.",
                               "When both of you use SHAI, it can tell whose snoring was whose."]),
      ("Over the week", ["Snoring trends across nights, a \"someone noticed\" check, and a short summary you can share.",
                         "How often dinner was close to bedtime, next to how you slept."]),
      ("Private by design", ["Snore recordings stay on your iPhone, and clips are kept only as long as you choose."]),
      ("Important", ["SHAI tracks snore-like sounds. It does not diagnose sleep apnea or any other condition. If you are worried about your sleep or breathing at night, talk to your doctor."])],
     []),
    ("faq", "FAQ",
     "SHAI Health FAQ: pricing, privacy, accuracy and devices",
     "Answers about SHAI Health: what it costs, which devices it runs on, what stays on your phone, how accurate photo estimates are, and what Aura can and cannot do.",
     "Questions about SHAI Health",
     "SHAI Health is free to start on iPhone and Apple Watch, SHAI Pro costs $9.99 a month or $59.99 a year in the US with a one-week free trial, and there is no SHAI account.",
     [],
     [("What is SHAI Health?", "An iPhone and Apple Watch app that brings your meals, steps, workouts, sleep and snoring into one picture of today, with Aura, a voice companion who knows your day."),
      ("How much does SHAI cost?", "SHAI is free to start. SHAI Pro is $9.99 a month or $59.99 a year in the US, with a one-week free trial. Your App Store shows the price where you live, and subscriptions renew until cancelled in your Apple ID settings."),
      ("What do I need?", "An iPhone with iOS 17 or later. An Apple Watch is optional and adds workouts with heart rate zones."),
      ("Do I need an account?", "No. There is no SHAI login, no ads, and nothing is sold or tracked across other apps."),
      ("Where is my data kept?", "Your food diary stays on your iPhone and is never uploaded as a whole. Meal photos pass through our server for analysis and are never stored there. Snore recordings stay on your iPhone."),
      ("How accurate are the photo estimates?", "They are estimates. SHAI reads the whole dish and its ingredients separately and shows where they differ, and you check the portions before logging."),
      ("Does SHAI use Apple Health?", "Yes, with your permission: it reads your recent weeks to build a daily food budget, and your activity, heart rate and sleep for Recovery. You can keep your Health data private from Aura with one tap; she then works from your food log alone."),
      ("What can Aura do?", "Answer questions about today's food, movement, sleep and recovery, log a meal when you say what you ate, open the screen you need, and search the web for general questions after asking you the first time."),
      ("Can SHAI diagnose sleep apnea or give medical advice?", "No. SHAI tracks snore-like sounds and is not a medical device. Aura is an AI assistant, not a clinician, and never diagnoses or advises on medicines. Ask your doctor or pharmacist."),
      ("How do I cancel SHAI Pro?", "In your Apple ID settings, under Subscriptions.")]),
]


def ld(obj):
    return f'<script type="application/ld+json">{json.dumps(obj, ensure_ascii=False)}</script>'


def head_tags(path, title, desc, image=None):
    url = SITE + path
    t, d = html.escape(title), html.escape(desc)
    return (f'<link rel="canonical" href="{url}">\n<meta property="og:type" content="website">\n'
            f'<meta property="og:site_name" content="SHAI Health">\n<meta property="og:title" content="{t}">\n'
            f'<meta property="og:description" content="{d}">\n<meta property="og:url" content="{url}">\n'
            + (f'<meta property="og:image" content="{image}">\n<meta property="og:image:width" content="1200">\n<meta property="og:image:height" content="630">\n<meta name="twitter:card" content="summary_large_image">\n'
               if image else f'<meta property="og:image" content="{ICON}">\n<meta name="twitter:card" content="summary">\n')
            + f'<meta name="apple-itunes-app" content="app-id=6807508071">')


NAV = "".join(f'<a href="/{p[0]}">{p[1]}</a>' for p in PAGES if p[0] != "faq") + '<a href="/faq">FAQ</a>'
FOOTER = ('<footer><div class="wrap row">\n  <div><span aria-hidden="true" style="font-weight:800;letter-spacing:.06em;color:var(--text)">SH&#923;I</span>'
          '<span class="sr" style="position:absolute;left:-9999px">SHAI</span> &middot; Food, Movement and Sleep</div>\n'
          f'  <div>{" &nbsp; ".join(f"<a href=\"/{p[0]}\">{p[1]}</a>" for p in PAGES)} &nbsp; <a href="/privacy">Privacy</a> &nbsp; '
          '<a href="/terms">Terms</a> &nbsp; <a href="/support">Support</a> &nbsp; <a href="/hey-aura">Hey Aura shortcut</a></div>\n</div></footer>')


def page(slug, label, title, desc, h1, answer, sections, faq):
    body = [f'<div class="kicker">SHAI Health</div><h1>{html.escape(h1)}</h1><p class="answer">{html.escape(answer)}</p>']
    for h, items in sections:
        body.append(f"<h2>{html.escape(h)}</h2>")
        body.append("<ul>" + "".join(f"<li>{html.escape(i)}</li>" for i in items) + "</ul>" if len(items) > 1
                    else f'<p{" class=\"note\"" if h in ("Important", "What it is not") else ""}>{html.escape(items[0])}</p>')
    for q, a in faq:
        body.append(f"<details open><summary>{html.escape(q)}</summary><p>{html.escape(a)}</p></details>")
    body.append(f'<p style="margin-top:36px"><a class="store" href="{STORE}">Download on the App Store</a></p>')
    body.append('<div class="more">' + "".join(f'<a href="/{p[0]}">{p[1]}<span>{html.escape(p[4])}</span></a>' for p in PAGES if p[0] != slug)
                + '<a href="/">SHAI Health home<span>Everything on one page</span></a></div>')
    crumbs = {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": 1, "name": "SHAI Health", "item": SITE},
        {"@type": "ListItem", "position": 2, "name": label, "item": f"{SITE}/{slug}"}]}
    lds = [ld(APP_LD), ld(crumbs)]
    if faq:
        lds.append(ld({"@context": "https://schema.org", "@type": "FAQPage", "mainEntity": [
            {"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": a}} for q, a in faq]}))
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>{html.escape(title)}</title>
<meta name="description" content="{html.escape(desc)}">
<link rel="icon" href="/img/shai-icon.png">
{head_tags('/' + slug, title, desc)}
{chr(10).join(lds)}
<style>{CSS}</style>
</head>
<body>
<header><div class="wrap bar">
  <a class="brand" href="/" aria-label="SHAI Health"><img src="/img/shai-icon.png" alt=""><span aria-hidden="true">SH&#923;I</span></a>
  <nav>{NAV}<a class="cta" href="{STORE}">Get SHAI</a></nav>
</div></header>
<main class="wrap"><article class="doc">
{chr(10).join(body)}
</article></main>
{FOOTER}
</body>
</html>
"""


for p in PAGES:
    open(os.path.join(ROOT, p[0] + ".html"), "w", encoding="utf-8").write(page(*p))

# Home page: canonical, Open Graph and structured data once (between markers, so a rerun replaces them), and footer links.
tags = ("<!-- seo:start (scripts/site.py) -->\n" + head_tags("/", "SHAI Health: snap your plate, know your day",
        re.search(r'<meta name="description" content="(.*?)"', home).group(1), SHARE_IMG) + "\n" + ld(APP_LD) + "\n" + ld(ORG_LD)
        + "\n<!-- seo:end -->")
home = re.sub(r"<!-- seo:start.*?<!-- seo:end -->\n?", "", home, flags=re.S)
home = home.replace('<link rel="icon" href="/img/shai-icon.png">', '<link rel="icon" href="/img/shai-icon.png">\n' + tags, 1)
home = re.sub(r"<footer>.*?</footer>", FOOTER.replace("\\", "\\\\"), home, count=1, flags=re.S)
open(os.path.join(ROOT, "share.html"), "w", encoding="utf-8").write(home)

paths = ["/"] + [f"/{p[0]}" for p in PAGES] + ["/hey-aura", "/privacy", "/terms", "/support"]
open(os.path.join(ROOT, "sitemap.xml"), "w").write(
    '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + "".join(f"  <url><loc>{SITE}{p}</loc></url>\n" for p in paths) + "</urlset>\n")
# Public pages open to search and AI search crawlers (OAI-SearchBot, Googlebot, Bingbot and the rest); the API is not content.
open(os.path.join(ROOT, "robots.txt"), "w").write(
    "User-agent: *\nAllow: /\nDisallow: /api/\n\nUser-agent: OAI-SearchBot\nAllow: /\nDisallow: /api/\n\n"
    f"Sitemap: {SITE}/sitemap.xml\n")
print("wrote", len(PAGES), "pages, sitemap.xml, robots.txt, home page tags")
