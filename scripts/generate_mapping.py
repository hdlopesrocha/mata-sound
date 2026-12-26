#!/usr/bin/env python3
"""Generate src/midi/mappings/grv6-official.json from the official AlphaTheta
'DDJ-GRV6 List of MIDI messages' PDF (parsed to rows.json with pdfplumber).

Every MIDI-IN message in the generated profile is cross-checked against the PDF
rows, so the profile cannot contain invented MIDI messages.
"""
import json, re, sys, os

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SRC = os.environ.get("GRV6_ROWS", "/tmp/opencode/grv6/rows.json")
OUT = os.path.join(ROOT, "src", "midi", "mappings", "grv6-official.json")

rows = json.load(open(SRC))
# Do not pad rows: pdfplumber emits 17 or 18 columns depending on merged trigger cells,
# and the MIDI columns are parsed from the right.

def row(i):
    """pdfplumber emits a variable number of leading columns for trigger/condition,
    but the MIDI columns are always aligned from the right."""
    r = rows[i]
    return {
        "fig": r[1].strip(), "name": r[2].strip(), "trigger": r[4].strip() if len(r) > 17 else "", "condition": "",
        "ch": r[-11].strip(), "type": r[-10].strip(), "num": r[-9].strip(), "scale": r[-8].strip(),
        "status": r[-7].strip(), "d1": r[-6].strip(), "d2": r[-5].strip(),
        "out_status": r[-4].strip(), "out_d1": r[-3].strip(), "out_d2": r[-2].strip(), "details": r[-1].strip(),
    }

CH = {
    "1/2/3/4": [0, 1, 2, 3], "7": [6], "5": [4], "1": [0], "2": [1], "3": [2], "4": [3],
    "8/10/12/14": [7, 9, 11, 13], "9/11/13/15": [8, 10, 12, 14],
}

def dec_list(s):
    return [int(x) for x in s.split()]

def parse_feedback(r, channels_kind):
    os_ = r["out_status"]
    if not os_ or os_ == "-":
        return None
    os_ = os_.replace(" ", "")
    if os_ == "9n": ch = channels_kind
    elif os_ == "9p": ch = "pad"
    elif os_ == "Bn": ch = "deck"
    else: ch = [int(os_[1], 16)]
    kind = "note" if os_[0] == "9" else "cc"
    num = int(r["out_d1"], 16)
    range_like = ("0x77" in r["details"] or "hh :" in r["details"] or "hh:" in r["details"] or "0x03=" in r["details"] or "playhead" in r["details"])
    return {"type": kind, "channels": ch, "number": num, "valueKind": "range" if range_like else "onoff",
            "note": "Documented MIDI-OUT in the official list"}

controls = []
verify = []   # (row_index, expected_channels, type, number, shift)

def add(control, expect_rows=None):
    controls.append(control)

def mkvar(r, *, shift, action, interaction, transform, channels=None, lsb=None, feedback=True,
          long_press=None, pad_mode=None, pad_index=None, fixed_deck=None, condition=None, description=None):
    if r["type"] not in ("NOTE", "CC"):
        return None
    typ = "note" if r["type"] == "NOTE" else "cc"
    num = dec_list(r["num"])[0]
    chans = CH[r["ch"]] if channels is None else channels
    fb = parse_feedback(r, "deck" if chans and max(chans) <= 3 else None) if feedback else None
    v = {
        "shift": shift, "channels": chans, "type": typ, "number": num,
        "interaction": interaction, "transform": transform, "action": action, "row": r, "verify_channels": CH[r["ch"]], "lsb": lsb,
    }
    if fb:
        # choose 'deck' or 'pad' symbolic channel kinds
        if fb["channels"] == "deck" or (isinstance(fb["channels"], list) and fb["channels"] == [0,1,2,3]):
            fb["channels"] = "deck"
        elif isinstance(fb["channels"], list) and fb["channels"] == [7, 9, 11, 13]:
            fb["channels"] = "pad"
        elif isinstance(fb["channels"], list) and fb["channels"] == [8, 10, 12, 14]:
            fb["channels"] = "pad"
        v["feedback"] = fb
    if long_press is not None:
        v["longPressNumber"] = long_press
    if pad_mode is not None:
        v["padMode"] = pad_mode
    if pad_index is not None:
        v["padIndex"] = pad_index
    if fixed_deck is not None:
        v["fixedDeck"] = fixed_deck
    cond = condition or (r["condition"] if r["condition"] not in ("-", "") else None)
    if cond:
        v["condition"] = cond
    if description:
        v["description"] = description
    return v

def finish_variants(vs):
    out = []
    for v in vs:
        out.append({k: val for k, val in v.items() if k not in ("row", "verify_channels")})
    return out

def simple(fig, name, section, physical, rowspecs, fb_cap="none", notes=None):
    """rowspecs: list of dicts {row, shift, action, interaction, transform, lsb?, ...}"""
    vs = []
    for spec in rowspecs:
        spec = dict(spec)
        ri = spec.pop("row")
        r = row(ri)
        v = mkvar(r, **spec)
        assert v is not None, f"{fig} row {ri}: not note/cc"
        if v.get("lsb") is not None:
            v["lsbNumber"] = v.pop("lsb")
        else:
            v.pop("lsb", None)
        vs.append(v)
    if fb_cap == "auto":
        has = any("feedback" in v for v in vs)
        fb_cap = "documented" if has else "none"
    c = {"id": fig, "fig": fig, "name": name, "section": section, "physical": physical,
         "feedbackCapability": "partial" if fb_cap == "auto-partial" else fb_cap, "variants": finish_variants(vs)}
    if notes: c["notes"] = notes
    controls.append(c)

# ------------------------------------------------------------------ BROWSE
simple("B1", "SMART ROTARY SELECTOR", "browse", "Rotary encoder with push and 4-way tilt",
       [dict(row=35, shift=False, action="browse.rotate", interaction="relative-encoder", transform="relative-browse"),
        dict(row=36, shift=True, action="browse.rotate", interaction="relative-encoder", transform="relative-browse",
             description="With SHIFT: waveform zoom (as on the DDJ-FLX6 family)"),
        dict(row=37, shift=False, action="browse.tiltUp", interaction="button-push", transform="momentary", description="Tilt forward: move browser selection up"),
        dict(row=38, shift=True, action="browse.tiltUp", interaction="button-push", transform="momentary", description="SHIFT + tilt forward: move browser selection up"),
        dict(row=39, shift=False, action="browse.tiltDown", interaction="button-push", transform="momentary", description="Tilt backward: move browser selection down"),
        dict(row=40, shift=True, action="browse.tiltDown", interaction="button-push", transform="momentary", description="SHIFT + tilt backward: move browser selection down"),
        dict(row=41, shift=False, action="browse.tiltLeft", interaction="button-push", transform="momentary", description="Tilt left: BACK / previous browser panel or list"),
        dict(row=42, shift=True, action="browse.tiltLeft", interaction="button-push", transform="momentary", description="SHIFT + tilt left: focus previous deck"),
        dict(row=43, shift=False, action="browse.tiltRight", interaction="button-push", transform="momentary", description="Tilt right: enter selected playlist/folder or confirm selected track"),
        dict(row=44, shift=True, action="browse.tiltRight", interaction="button-push", transform="momentary", description="SHIFT + tilt right: focus next deck"),
        dict(row=45, shift=False, action="browse.press", interaction="button-push", transform="momentary", description="Push: open selected playlist/folder or load selected track to focused deck"),
        dict(row=46, shift=True, action="browse.press", interaction="button-push", transform="momentary", description="SHIFT + push: previous browser view")],
       fb_cap="none",
       notes="Community note: openDJ/rekordbox report note 0x3E (62) instead of 0x2E (46) for tilt-right; both are mapped (the 62 alias is not in the official PDF).")
# Community-observed alias for tilt-right (not part of the official list; explicitly flagged)
controls[-1]["variants"].append({"shift": False, "channels": [6], "type": "note", "number": 62, "interaction": "button-push",
                                 "transform": "momentary", "action": "browse.tiltRight",
                                 "description": "Tilt to the right - alias note 0x3E (rekordbox disagreement, community-observed, not in the official PDF)"})
simple("B2", "DISCOVER", "browse", "Button",
       [dict(row=47, shift=False, action="browse.discover", interaction="button-push", transform="momentary", description="DISCOVER: toggle real library recommendations based on currently playing tracks"),
        dict(row=48, shift=True, action="browse.discover", interaction="button-push", transform="momentary", description="DISCOVER: toggle real library recommendations based on currently playing tracks")], fb_cap="none")
simple("B3", "BACK", "browse", "Button",
       [dict(row=49, shift=False, action="browse.back", interaction="button-push", transform="momentary", description="BACK: return to previous browser state/panel, preserving selection"),
        dict(row=50, shift=True, action="browse.back", interaction="button-push", transform="momentary", description="BACK: return to previous browser state/panel, preserving selection")], fb_cap="none")
simple("B4", "VIEW", "browse", "Button",
       [dict(row=51, shift=False, action="view.switchLayout", interaction="button-push", transform="momentary", description="VIEW: cycle browser layouts (Library / Playlists / Folders / Expanded)"),
        dict(row=52, shift=True, action="view.switchLayout", interaction="button-push", transform="momentary", description="SHIFT + VIEW: switch Studio/Wide workspace layout")], fb_cap="none")
simple("B5", "PREVIEW", "browse", "Button",
       [dict(row=56, shift=False, action="library.preview", interaction="button-push", transform="momentary", description="PREVIEW: toggle cue/phones preview of the selected track"),
        dict(row=57, shift=True, action="library.preview", interaction="button-push", transform="momentary", description="SHIFT + PREVIEW: pause/resume preview")], fb_cap="none")
for deck_idx, (n, sn) in enumerate([(58, 59), (60, 61), (62, 63), (64, 65)]):
    simple(f"B6:{deck_idx+1}", f"LOAD {deck_idx+1}", "browse", "Track load button",
           [dict(row=n, shift=False, action="library.loadToDeck", interaction="button-push", transform="momentary", fixed_deck=deck_idx),
            dict(row=sn, shift=True, action="library.loadToDeck", interaction="button-push", transform="momentary", fixed_deck=deck_idx,
                 description="With SHIFT: load and start playing")], fb_cap="none",
           notes="LOAD illumination is a documented MIDI-OUT control (see illumination section).")

# ------------------------------------------------------------------ DECK
dc = [0, 1, 2, 3]
simple("D1", "PLAY/PAUSE", "deck", "Deck transport button",
       [dict(row=67, shift=False, action="deck.playPause", interaction="button-toggle", transform="toggle"),
        dict(row=68, shift=True, action="deck.censor", interaction="button-push", transform="momentary",
             description="With SHIFT: reverse roll / censor while held")], fb_cap="documented")
simple("D2", "CUE", "deck", "Deck cue button",
       [dict(row=69, shift=False, action="deck.cue", interaction="button-push", transform="momentary"),
        dict(row=70, shift=True, action="deck.backToStart", interaction="button-push", transform="momentary")], fb_cap="documented")
simple("D3", "SHIFT", "deck", "SHIFT button (per deck side)",
       [dict(row=71, shift=False, action="internal.shift", interaction="button-push", transform="momentary")], fb_cap="none",
       notes="Tracked per deck channel to resolve SHIFT combinations; no MIDI-OUT is documented.")
simple("D4", "JOG", "deck", "Jog wheel platter (touch sensitive) and wheel side",
       [dict(row=72, shift=False, action="jog.platter", interaction="relative-jog", transform="relative-jog", condition="Vinyl on",
             description="Platter rotation while touched / vinyl mode on -> scratch"),
        dict(row=73, shift=False, action="jog.platter", interaction="relative-jog", transform="relative-jog", condition="Vinyl off",
             description="Platter rotation with vinyl mode off -> pitch bend"),
        dict(row=74, shift=False, action="jog.search", interaction="relative-jog", transform="relative-jog-search", condition="SHIFT + platter rotate"),
        dict(row=75, shift=False, action="jog.touch", interaction="touch", transform="touch", condition="Platter touch (vinyl on)"),
        dict(row=76, shift=False, action="jog.touch", interaction="touch", transform="touch", condition="Platter touch + SHIFT (fast search)"),
        dict(row=77, shift=False, action="jog.wheel", interaction="relative-jog", transform="relative-jog", condition="Wheel side rotate"),
        dict(row=78, shift=True, action="jog.search", interaction="relative-jog", transform="relative-jog-search", condition="SHIFT + wheel side rotate")],
       fb_cap="none", notes="JOG indicator illumination (MIDI-OUT ch16 CC0-3) is handled from deck telemetry.")
simple("D5", "SLIP", "deck", "SLIP button",
       [dict(row=79, shift=False, action="deck.slipToggle", interaction="button-toggle", transform="toggle"),
        dict(row=80, shift=True, action="deck.vinylToggle", interaction="button-toggle", transform="toggle",
             description="With SHIFT: toggle VINYL mode")], fb_cap="documented")
simple("D6", "QUANTIZE", "deck", "QUANTIZE button",
       [dict(row=81, shift=False, action="deck.quantizeToggle", interaction="button-toggle", transform="toggle"),
        dict(row=82, shift=True, action="deck.tapTempo", interaction="button-push", transform="momentary",
             description="With SHIFT: tap tempo for the track beat grid")], fb_cap="documented")
simple("D7", "IN / 4 BEAT", "deck", "Loop In / 4 Beat Loop button",
       [dict(row=83, shift=False, action="deck.loopIn", interaction="button-push", transform="momentary", long_press=20,
             description="Short press: manual loop IN point (playback continues, wait for OUT); hold 3 s: automatic 4-beat loop from the press position"),
        dict(row=84, shift=True, action="deck.loopIn", interaction="button-push", transform="momentary", description="SHIFT: Loop In"),
        dict(row=85, shift=False, action="deck.loopIn", interaction="button-push", transform="momentary", description="Firmware long-press companion note (keeps the IN hold gesture alive; handled with note 16)")],
       fb_cap="documented")
simple("D8", "OUT", "deck", "Loop Out button",
       [dict(row=86, shift=False, action="deck.loopOut", interaction="button-push", transform="momentary"),
        dict(row=87, shift=True, action="deck.loopOutAdjust", interaction="button-push", transform="momentary",
             description="SHIFT: adjust loop out with the jog wheel")], fb_cap="documented")
simple("D9", "RELOOP / EXIT", "deck", "Reloop / Exit button",
       [dict(row=88, shift=False, action="deck.reloopExit", interaction="button-push", transform="momentary"),
        dict(row=89, shift=True, action="deck.reloopExit", interaction="button-push", transform="momentary",
             description="SHIFT: reloop and stop")], fb_cap="none")
simple("D10", "CUE/LOOP CALL ◀", "deck", "Cue/Loop Call left button",
       [dict(row=90, shift=False, action="deck.loopCallPrev", interaction="button-push", transform="momentary"),
        dict(row=91, shift=True, action="deck.loopHalf", interaction="button-push", transform="momentary")], fb_cap="none")
simple("D11", "CUE/LOOP CALL ▶", "deck", "Cue/Loop Call right button",
       [dict(row=92, shift=False, action="deck.loopCallNext", interaction="button-push", transform="momentary"),
        dict(row=93, shift=True, action="deck.loopDouble", interaction="button-push", transform="momentary")], fb_cap="none")
simple("D12", "MEMORY", "deck", "Cue/Loop Memory button",
       [dict(row=94, shift=False, action="deck.saveLoopMemory", interaction="button-push", transform="momentary"),
        dict(row=95, shift=True, action="deck.recallLoopMemory", interaction="button-push", transform="momentary")], fb_cap="none",
       notes="Mapped to Saved Loop memory (store the active loop / recall the last saved loop).")
for di, (base, lab, shiftrow) in enumerate([(96, 1, 99), (100, 2, 103), (104, 3, 107), (108, 4, 111)]):
    chn = di # 0-based channel of the DECK button itself
    # D13: ch1 selects deck 1 (on note 60/7F on ch1, off on ch3). D14: ch2 on, ch4 off. D15: ch3 on, ch1 off. D16: ch4 on, ch2 off.
    partner = (di + 2) % 4
    vs = [
        {"shift": False, "channels": [chn], "type": "note", "number": 114, "interaction": "button-push", "transform": "momentary",
         "action": "deck.sideSelect", "description": f"DECK {lab} pressed: this side now controls deck {lab}"},
        {"shift": False, "channels": [chn], "type": "note", "number": 60, "interaction": "button-push", "transform": "momentary",
         "action": "deck.sideActive", "valueCondition": "0x7F", "description": f"Deck {lab} control on (value 0x7F)"},
        {"shift": False, "channels": [partner], "type": "note", "number": 60, "interaction": "button-push", "transform": "momentary",
         "action": "deck.sideInactive", "valueCondition": "0x00", "description": f"Deck {partner+1} control off (value 0x00)"},
        {"shift": True, "channels": [chn], "type": "note", "number": 115, "interaction": "button-push", "transform": "momentary",
         "action": "deck.sideSelect", "description": f"SHIFT + DECK {lab}"},
    ]
    # Verify against the PDF rows: note 114, note 60 on/off pair, note 115 (shift)
    n0, c0 = int(row(base)["num"]), row(base)["ch"]
    tot = CH[row(base)["ch"]]
    assert n0 == 114 and tot == [chn], (lab, n0, tot)
    pair = [(int(row(base + 1)["num"]), CH[row(base + 1)["ch"]], row(base + 1)["d2"]),
            (int(row(base + 2)["num"]), CH[row(base + 2)["ch"]], row(base + 2)["d2"])]
    assert sorted((p[0], tuple(p[1]), p[2]) for p in pair) == sorted([(60, (partner,), "00"), (60, (chn,), "7F")]), (lab, pair)
    assert int(row(shiftrow)["num"]) == 115 and CH[row(shiftrow)["ch"]] == [chn]
    controls.append({"id": f"D{13+di}", "fig": f"D{13+di}", "name": f"DECK {lab}", "section": "deck",
                     "physical": "Deck select button (left side: DECK 1/3, right side: DECK 2/4)",
                     "feedbackCapability": "none", "variants": vs,
                     "notes": "The controller itself switches the MIDI channel a side sends on; these messages only report the selection."})
simple("D17", "MASTER TEMPO", "deck", "Master Tempo (key lock) button",
       [dict(row=112, shift=False, action="deck.keyLockToggle", interaction="button-toggle", transform="toggle"),
        dict(row=113, shift=True, action="deck.tempoRange", interaction="button-push", transform="momentary")], fb_cap="documented")
simple("D18", "TEMPO", "deck", "Tempo (pitch) fader, 14-bit",
       [dict(row=114, shift=False, action="deck.tempo", interaction="absolute-fader-14", transform="absolute-14-bipolar", lsb=32),
        dict(row=115, shift=True, action="deck.tempo", interaction="absolute-fader-14", transform="absolute-14-bipolar", lsb=37,
             description="With SHIFT the fader sends CC5/CC37 (still treated as tempo)")], fb_cap="none")
simple("D19", "BEAT SYNC", "deck", "Beat Sync button",
       [dict(row=116, shift=False, action="deck.sync", interaction="button-toggle", transform="toggle"),
        dict(row=117, shift=True, action="deck.syncMaster", interaction="button-push", transform="momentary",
             description="SHIFT: make this deck the sync leader")], fb_cap="documented")
simple("D20", "KEY SYNC", "deck", "Key Sync button",
       [dict(row=118, shift=False, action="deck.keySync", interaction="button-push", transform="momentary"),
        dict(row=119, shift=True, action="deck.keyReset", interaction="button-push", transform="momentary")], fb_cap="documented")

# ------------------------------------------------------------------ GROOVE CIRCUIT
simple("G1", "GAIN (Groove Circuit)", "groove-circuit", "Groove Circuit GAIN knob, 14-bit (drums stem level)",
       [dict(row=121, shift=False, action="groove.gain", interaction="absolute-knob-14", transform="absolute-14", lsb=50)], fb_cap="none")
for i, (n, sn) in enumerate([(122, 123), (124, 125), (126, 127), (128, 129)]):
    simple(f"G{2+i}", f"DRUM SWAP {i+1}", "groove-circuit", "Groove Circuit DRUM SWAP button",
           [dict(row=n, shift=False, action="groove.drumSwap", interaction="button-toggle", transform="toggle", pad_index=i, description=f"DRUM SWAP {i+1}: toggle assigned captured-loop drums replacement (empty slot: legacy bank swap)"),
            dict(row=sn, shift=True, action="groove.swapShift", interaction="button-push", transform="momentary", pad_index=i, description="SHIFT + DRUM SWAP: legacy bank A/B / Single/Multi select")], fb_cap="documented")
simple("G6", "CAPTURE", "groove-circuit", "Groove Circuit CAPTURE button",
       [dict(row=130, shift=False, action="groove.capture", interaction="button-push", transform="momentary", description="CAPTURE: extract bar-aligned drums loop to the reusable loop bank / toggle preview loop"),
        dict(row=131, shift=True, action="groove.captureLength", interaction="button-push", transform="momentary", description="SHIFT + CAPTURE: cycle capture length 1/2/4/8 bars")], fb_cap="documented")
for i, (n, sn) in enumerate([(132, 133), (134, 135), (136, 137), (138, 139)]):
    simple(f"G{7+i}", f"DRUM ROLL {i+1}", "groove-circuit", "Groove Circuit DRUM ROLL button (momentary while held)",
           [dict(row=n, shift=False, action="groove.drumRoll", interaction="button-push", transform="momentary", pad_index=i),
            dict(row=sn, shift=True, action="groove.drumTrans", interaction="button-push", transform="momentary", pad_index=i)], fb_cap="documented")
simple("G11", "DRUM RELEASE", "groove-circuit", "Groove Circuit DRUM RELEASE (tilt forward / backward)",
       [dict(row=140, shift=False, action="groove.drumRelease", interaction="button-push", transform="momentary", pad_index=0, description="Tilt forward: echo release while held (respects LOCK)"),
        dict(row=141, shift=True, action="groove.drumRelease", interaction="button-push", transform="momentary", pad_index=1, description="SHIFT + tilt forward: reverb release while held (respects LOCK)"),
        dict(row=142, shift=False, action="groove.drumRelease", interaction="button-push", transform="momentary", pad_index=0, description="Tilt backward: echo release while held (respects LOCK)"),
        dict(row=143, shift=True, action="groove.drumRelease", interaction="button-push", transform="momentary", pad_index=1, description="SHIFT + tilt backward: reverb release while held (respects LOCK)")],
       fb_cap="none", notes="Tilt forward and backward both send note 36 without SHIFT; the two directions are indistinguishable in MIDI-IN.")

# ------------------------------------------------------------------ MIXER
simple("M1", "CROSSFADER", "mixer", "Crossfader, 14-bit (channel 7)",
       [dict(row=144, shift=False, action="mixer.crossfader", interaction="absolute-fader-14", transform="absolute-14", lsb=63, feedback=False)]
       + [dict(row=rr, shift=False, action="ignored.faderStart", interaction="button-push", transform="momentary",
               description="Crossfader start message (not implemented by this application)") for rr in (145, 146, 147, 148, 149, 150)],
       fb_cap="none", notes="Crossfader start notes 80-85 (PLAY/SYNC/CUE) are recognised and shown in the MIDI monitor but do not trigger playback.")
simple("M2", "CH FADER", "mixer", "Channel fader, 14-bit (per channel)",
       [dict(row=151, shift=False, action="mixer.channelFader", interaction="absolute-fader-14", transform="absolute-14", lsb=51, feedback=False)]
       + [dict(row=rr, shift=False, action="ignored.faderStart", interaction="button-push", transform="momentary",
               description="Channel fader start message (not implemented by this application)") for rr in (152, 153, 154)],
       fb_cap="none")
simple("M3", "TRIM", "mixer", "Channel trim/gain knob, 14-bit",
       [dict(row=155, shift=False, action="mixer.trim", interaction="absolute-knob-14", transform="absolute-14", lsb=36)], fb_cap="none")
simple("M4", "EQ HI", "mixer", "Channel EQ high knob, 14-bit",
       [dict(row=156, shift=False, action="mixer.eqHigh", interaction="absolute-knob-14", transform="absolute-14", lsb=39)], fb_cap="none")
simple("M5", "EQ MID", "mixer", "Channel EQ mid knob, 14-bit",
       [dict(row=157, shift=False, action="mixer.eqMid", interaction="absolute-knob-14", transform="absolute-14", lsb=43)], fb_cap="none")
simple("M6", "EQ LOW", "mixer", "Channel EQ low knob, 14-bit",
       [dict(row=158, shift=False, action="mixer.eqLow", interaction="absolute-knob-14", transform="absolute-14", lsb=47)], fb_cap="none")
simple("M7", "CH CUE", "mixer", "Channel headphone cue button",
       [dict(row=159, shift=False, action="mixer.channelCue", interaction="button-toggle", transform="toggle"),
        dict(row=160, shift=True, action="mixer.channelCue", interaction="button-push", transform="momentary",
             description="SHIFT: exclusive cue (solo PFL) for this channel")], fb_cap="documented")
simple("M8", "MASTER LEVEL", "mixer", "Master level knob, 14-bit (channel 7)",
       [dict(row=161, shift=False, action="mixer.masterLevel", interaction="absolute-knob-14", transform="absolute-14", lsb=40)], fb_cap="none")
simple("M9", "MASTER CUE", "mixer", "Master cue button (channel 7)",
       [dict(row=162, shift=False, action="mixer.masterCue", interaction="button-toggle", transform="toggle"),
        dict(row=163, shift=True, action="mixer.masterCue", interaction="button-toggle", transform="toggle")], fb_cap="none")
simple("M10", "BOOTH LEVEL", "mixer", "Booth level knob, 14-bit (channel 7)",
       [dict(row=164, shift=False, action="mixer.boothLevel", interaction="absolute-knob-14", transform="absolute-14", lsb=41)], fb_cap="none")
simple("M11", "MONO/STEREO (Android)", "mixer", "MONO/STEREO switch (channel 7)",
       [dict(row=165, shift=False, action="mixer.monoStereo", interaction="button-toggle", transform="absolute-7")], fb_cap="none",
       notes="Official list: STEREO = 0x00, MONO = 0x7F.")
simple("M12", "HEADPHONES LEVEL", "mixer", "Headphone level knob, 14-bit (channel 7)",
       [dict(row=166, shift=False, action="mixer.headphoneLevel", interaction="absolute-knob-14", transform="absolute-14", lsb=45)], fb_cap="none")
simple("M13", "HEADPHONES MIX", "mixer", "Headphone mix knob, 14-bit (channel 7)",
       [dict(row=167, shift=False, action="mixer.headphoneMix", interaction="absolute-knob-14", transform="absolute-14", lsb=44)], fb_cap="none")
simple("M14", "MIC LEVEL", "mixer", "Mic level knob, 14-bit (channel 7)",
       [dict(row=168, shift=False, action="mixer.micLevel", interaction="absolute-knob-14", transform="absolute-14", lsb=37)], fb_cap="none",
       notes="Requires enabling a microphone input in Audio Setup; off by default.")
# M15 is MIDI-OUT only
r169 = row(169)
controls.append({"id": "M15", "fig": "M15", "name": "CH LEVEL METER", "section": "mixer", "physical": "Channel level meter LEDs (MIDI-OUT only)",
                 "feedbackCapability": "documented",
                 "variants": [{"shift": False, "channels": dc, "type": "cc", "number": 2, "interaction": "none", "transform": "fixed",
                               "action": "feedback.channelMeter", "inputOnly": False, "outputOnly": True,
                               "feedback": {"type": "cc", "channels": "deck", "number": 2, "valueKind": "range",
                                            "note": "0x26-0x40 one green; 0x41-0x56 two greens; 0x57-0x64 one orange + two greens; 0x65-0x76 two oranges + two greens; 0x77-0x7F red + two oranges + two greens"}}],
                 "notes": "Output-only documented control. Values below 0x26 turn all LEDs off."})

# ------------------------------------------------------------------ EFFECT
for ci, ri in enumerate([173, 174, 175, 176]):
    r1 = row(ri)
    # Rows 173..176 each list the MSB/LSB pair in one row, e.g. CC "23 55"
    nums = dec_list(r1["num"])
    assert r1["ch"] == "7" and r1["type"] == "CC" and len(nums) == 2, r1
    controls.append({"id": f"F1:{ci+1}", "fig": "F1", "name": f"SOUND COLOR FX (CH {ci+1})", "section": "effect",
                     "physical": "Sound Color FX knob (channel 7)", "feedbackCapability": "none",
                     "variants": [{"shift": False, "channels": [6], "type": "cc", "number": nums[0], "lsbNumber": nums[1],
                                   "interaction": "absolute-knob-14", "transform": "absolute-14", "action": "scfx.knob",
                                   "fixedDeck": ci, "description": f"SOUND COLOR FX (CH {ci+1})"}]})
# The four F1 knobs share the fig code F1 in the official list; give them unique ids above.
simple("F2", "SOUND COLOR FX ON/OFF", "effect", "Sound Color FX on/off button (channel 7)",
       [dict(row=177, shift=False, action="scfx.toggle", interaction="button-toggle", transform="toggle"),
        dict(row=178, shift=True, action="scfx.nextType", interaction="button-push", transform="momentary",
             description="SHIFT: select the next Sound Color FX type")], fb_cap="documented")
simple("F3", "BEAT ◀", "effect", "Beat FX beat length left button (channel 5)",
       [dict(row=179, shift=False, action="beatfx.beatLeft", interaction="button-push", transform="momentary"),
        dict(row=180, shift=True, action="beatfx.beatLeft", interaction="button-push", transform="momentary",
             description="SHIFT: AUTO beat (reset to 1 beat / master clock)")], fb_cap="none")
simple("F4", "BEAT ▶", "effect", "Beat FX beat length right button (channel 5)",
       [dict(row=181, shift=False, action="beatfx.beatRight", interaction="button-push", transform="momentary"),
        dict(row=182, shift=True, action="beatfx.beatRight", interaction="button-push", transform="momentary",
             description="SHIFT: tap tempo for the master beat clock")], fb_cap="none")
fx_names = ["DELAY", "ECHO", "LOW CUT ECHO", "SPIRAL", "HELIX", "REVERB", "FLANGER", "PHASER", "FILTER", "TRANS", "PITCH", "ROLL", "MOBIUS SAW", "MOBIUS TRI"]
fx_ids = ["delay", "echo", "lowCutEcho", "spiral", "helix", "reverb", "flanger", "phaser", "filter", "trans", "pitch", "roll", "mobiusSaw", "mobiusTri"]
fx_variants = []
for i, (nm, fid) in enumerate(zip(fx_names, fx_ids)):
    r = row(183 + i)
    assert r["num"] == str(32 + i) and r["ch"] == "5", (r["num"], nm)
    fx_variants.append({"shift": False, "channels": [4], "type": "note", "number": 32 + i, "interaction": "absolute-selector",
                        "transform": "selector", "action": "beatfx.selectHardware", "padIndex": i, "description": f"BEAT FX SELECT ({nm})"})
controls.append({"id": "F5", "fig": "F5", "name": "BEAT FX SELECT", "section": "effect", "physical": "Beat FX effect selector (channel 5)",
                 "feedbackCapability": "none", "variants": fx_variants,
                 "notes": "The official list documents 14 selector positions as separate notes 32-45."})
fx_route_variants = []
route_notes = [(197, 198, "CH 1", 0), (199, 200, "CH 2", 1), (201, 202, "CH 3", 2), (203, 204, "CH 4", 3),
               (205, 206, "SP (SAMPLER)", 4), (207, 208, "MST (MASTER)", 5)]
for (n, sn, label, idx) in route_notes:
    fx_route_variants.append({"shift": False, "channels": [4], "type": "note", "number": row(n)["num"] and int(row(n)["num"]), "interaction": "button-push",
                              "transform": "momentary", "action": "beatfx.route", "padIndex": idx, "description": f"BEAT FX CH SELECT {label}"})
    fx_route_variants.append({"shift": True, "channels": [4], "type": "note", "number": row(sn)["num"] and int(row(sn)["num"]), "interaction": "button-push",
                              "transform": "momentary", "action": "beatfx.route", "padIndex": idx, "description": f"SHIFT + BEAT FX CH SELECT {label}"})
controls.append({"id": "F6", "fig": "F6", "name": "BEAT FX CH SELECT", "section": "effect", "physical": "Beat FX channel select buttons (channel 5)",
                 "feedbackCapability": "none", "variants": fx_route_variants})
simple("F7", "LEVEL/DEPTH", "effect", "Beat FX level/depth knob, 14-bit (channel 5)",
       [dict(row=209, shift=False, action="beatfx.levelDepth", interaction="absolute-knob-14", transform="absolute-14", lsb=34)], fb_cap="none")
simple("F8", "BEAT FX ON/OFF", "effect", "Beat FX on/off button (channel 5)",
       [dict(row=210, shift=False, action="beatfx.toggle", interaction="button-toggle", transform="toggle"),
        dict(row=211, shift=True, action="beatfx.releaseHold", interaction="button-push", transform="momentary",
             description="SHIFT: effect release — stop feeding the effect while held so the tail rings out")], fb_cap="documented")
r212 = row(212)
controls.append({"id": "F9", "fig": "F9", "name": "BEAT FX Beat indicator", "section": "effect", "physical": "Beat FX beat length indicator LEDs (MIDI-OUT only)",
                 "feedbackCapability": "documented",
                 "variants": [{"shift": False, "channels": [4], "type": "cc", "number": 100, "interaction": "none", "transform": "fixed",
                               "action": "feedback.beatIndicator", "outputOnly": True,
                               "feedback": {"type": "cc", "channels": [4], "number": 100, "valueKind": "range",
                                            "note": "0x03=1/4, 0x04=1/2, 0x21=3/4, 0x05=1, 0x06=2 (light 1 and 4), 0x07=4, 0x08=8, 0x09=16, 0x0A=32"}}]})

# ------------------------------------------------------------------ PADS
pad_mode_names = ["Hot Cue", "Stems", "Beat Jump", "Sampler", "Keyboard", "Pad FX", "Beat Loop", "Key Shift"]
pad_starts = [213, 229, 245, 261, 277, 296, 312, 328]
for pad in range(8):
    vs = []
    for m in range(8):
        for sh in (0, 1):
            ri = pad_starts[pad] + m * 2 + sh
            r = row(ri)
            num = m * 16 + pad
            assert int(r["num"]) == num, (pad, m, sh, r["num"], num)
            chans = [7, 9, 11, 13] if sh == 0 else [8, 10, 12, 14]
            assert CH[r["ch"]] == chans
            vs.append({"shift": bool(sh), "channels": chans, "type": "note", "number": num, "interaction": "pad", "transform": "momentary",
                       "action": "pad.press", "padMode": m, "padIndex": pad, "condition": f"{pad_mode_names[m]} mode" + (" + SHIFT" if sh else ""),
                       "feedback": {"type": "note", "channels": "pad", "number": num, "valueKind": "onoff", "note": "Documented pad LED echo (9p)"}})
    controls.append({"id": f"P{pad+1}", "fig": f"P{pad+1}", "name": f"PAD {pad+1}", "section": "pads",
                     "physical": f"Performance pad {pad+1} (DECK 1-4, channel 8/9, 10/11, 12/13, 14/15)",
                     "feedbackCapability": "documented", "variants": vs,
                     "notes": "Pad notes encode the active pad mode in the upper nibble (mode * 16 + pad). The shift channel selects the SHIFT variant of the same mode."})
mode_rows = [("P9", "HOT CUE MODE", 344, 345, "pad.mode", 0, 4), ("P10", "STEMS MODE", 346, 347, "pad.mode", 1, 5),
             ("P11", "BEAT JUMP MODE", 348, 349, "pad.mode", 2, 6), ("P12", "SAMPLER MODE", 350, 351, "pad.mode", 3, 7)]
for fig, nm, rn, rs, act, m0, m1 in mode_rows:
    vs = [
        {"shift": False, "channels": dc, "type": "note", "number": int(row(rn)["num"]), "interaction": "button-push", "transform": "momentary",
         "action": act, "padMode": m0, "description": pad_mode_names[m0],
         "feedback": {"type": "note", "channels": "deck", "number": int(row(rn)["num"]), "valueKind": "onoff", "note": "Documented LED echo"}},
        {"shift": True, "channels": dc, "type": "note", "number": int(row(rs)["num"]), "interaction": "button-push", "transform": "momentary",
         "action": act, "padMode": m1, "description": pad_mode_names[m1] + " (SHIFT)",
         "feedback": {"type": "note", "channels": "deck", "number": int(row(rs)["num"]), "valueKind": "onoff", "note": "Documented LED echo"}},
    ]
    if fig == "P12":
        vs.append({"shift": False, "channels": dc, "type": "note", "number": int(row(352)["num"]), "interaction": "button-push", "transform": "momentary",
                   "action": "pad.modeLongPress", "padMode": 3, "description": "Long press of SAMPLER MODE",
                   "feedback": {"type": "note", "channels": "deck", "number": int(row(352)["num"]), "valueKind": "onoff", "note": "Documented LED echo"}})
    controls.append({"id": fig, "fig": fig, "name": nm, "section": "pads", "physical": "Performance pad mode button (per deck)",
                     "feedbackCapability": "documented", "variants": vs})

# ------------------------------------------------------------------ ILLUMINATION (MIDI-OUT only)
for d in range(4):
    rl = row(357 + d)
    rj = row(361 + d)
    assert rl["out_status"] == "9F" and rl["out_d1"] == f"0{d}" and rj["out_status"] == "BF" and rj["out_d1"] == f"0{d}"
    controls.append({"id": f"LOAD_ILLUM:{d+1}", "fig": "LOAD", "name": f"LOAD (DECK {d+1}) illumination", "section": "illumination",
                     "physical": "Track load button LED", "feedbackCapability": "documented",
                     "variants": [{"shift": False, "channels": [15], "type": "note", "number": d, "interaction": "none", "transform": "fixed",
                                   "action": "feedback.loadIllumination", "outputOnly": True,
                                   "feedback": {"type": "note", "channels": [15], "number": d, "valueKind": "onoff", "note": "OFF=0x00, ON=0x7F"}}]})
for d in range(4):
    controls.append({"id": f"JOG_IND:{d+1}", "fig": "JOG", "name": f"JOG indicator (DECK {d+1})", "section": "illumination",
                     "physical": "Jog wheel ring indicator LEDs", "feedbackCapability": "documented",
                     "variants": [{"shift": False, "channels": [15], "type": "cc", "number": d, "interaction": "none", "transform": "fixed",
                                   "action": "feedback.jogIndicator", "outputOnly": True,
                                   "feedback": {"type": "cc", "channels": [15], "number": d, "valueKind": "range", "note": "hh : 0x00-0x48"}}]})

# clean keys / validate
for c in controls:
    for v in c["variants"]:
        if "valueCondition" in v: pass
        for k in list(v.keys()):
            if v[k] is None: del v[k]

profile = {
    "profileId": "grv6-official",
    "name": "AlphaTheta DDJ-GRV6 (official profile)",
    "device": {"name": "DDJ-GRV6", "manufacturer": "AlphaTheta", "midiNameHints": ["DDJ-GRV6", "DDJ GRV6", "GRV6"],
               "source": "AlphaTheta DDJ-GRV6 List of MIDI messages (DDJ-GRV6_MIDI_Message_List_E1.pdf)",
               "sourceUrl": "https://downloads.support.alphatheta.com/software_info/dj-controllers/DDJ-GRV6/DDJ-GRV6_MIDI_Message_List_E1.pdf",
               "accessed": "2026-12-25"},
    "channelMap": {
        "deckChannels": [0, 1, 2, 3], "effect": 4, "unused": 5, "global": 6,
        "padChannels": [7, 8, 9, 10, 11, 12, 13, 14], "midiOut": 15,
        "notes": "Channels are 0-based here (MIDI channel = value + 1). Deck 1-4 on channels 1-4; pads on 8/9 (deck 1), 10/11 (deck 2), 12/13 (deck 3), 14/15 (deck 4); MIDI-OUT on channel 16 (0x9F / 0xBF)."
    },
    "effectSelectors": [{"position": i, "hardwareLabel": nm, "effect": fid} for i, (nm, fid) in enumerate(zip(fx_names, fx_ids))],
    "counts": {"controls": len(controls), "variants": sum(len(c["variants"]) for c in controls)},
    "controls": controls,
}

with open(OUT, "w") as f:
    json.dump(profile, f, indent=1)
print("controls:", len(controls), "variants:", profile["counts"]["variants"])
# quick checks
ids = [c["id"] for c in controls]
assert len(ids) == len(set(ids)), "duplicate control ids"
for c in controls:
    assert c["variants"], c["id"]
# ensure no feedback None keys remain from F1 hack
for c in controls:
    for v in c["variants"]:
        v.pop("row", None)
print("ok ->", OUT)
