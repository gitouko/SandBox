/*
 * SandBox VEGAS inventory (read-only research utility), part of SandBox.
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * Run it from VEGAS Pro (Tools > Scripting > Run Script...). It lists the
 * plug-ins this VEGAS installation offers (Video FX, Audio FX, transitions,
 * generators, compositors): name, UniqueID, ClassID, whether VEGAS reports it
 * as OFX, its folders and its preset names. If you choose so, it also lists the
 * effects used in the project that is open, with the parameter names and types
 * VEGAS reports for OFX ones (VEGAS's scripting interface does not expose the
 * parameters of non-OFX plug-ins).
 *
 * What it does not do: it never changes the project, any plug-in, the registry
 * or VEGAS's preferences (it only reads properties and enumerates lists), it
 * makes no network request, collects no account data, and writes exactly one
 * file: the JSON file you choose in the Save dialog. It records the open
 * project's file name, not its folder. Nothing is sent anywhere: give the file
 * to SandBox's developers only if you want to.
 *
 * VEGAS Pro 14 and later: as is (namespace ScriptPortal.Vegas).
 * VEGAS Pro 13 and earlier (Sony): replace "using ScriptPortal.Vegas;" with
 * "using Sony.Vegas;".
 *
 * Every VEGAS property is read by name through reflection, so a property that
 * a VEGAS version lacks (or that throws, like ClassID for OFX plug-ins) is
 * written as null instead of stopping the script. The language level is kept
 * to C# 5, which VEGAS's script compiler accepts.
 *
 * Status: version 1 ran in the owner's VEGAS Pro 18 (2026-12). Version 2 (SandBox 0.2.4) adds, still
 * read-only: compositor roots under more property names (with the property list of the Vegas object
 * when none is found), every occurrence's place (track, event and chain index, capped), vector and
 * color values as numbers, OFX parameters' keyframe counts, and the bus tracks (the Master Bus's
 * volume, mute and effects where the API exposes them). Version 2 is compiled and exercised against
 * stand-in classes outside VEGAS (see tools/vegas/README.md); it has not run inside VEGAS yet.
 */

using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Text;
using System.Windows.Forms;
using ScriptPortal.Vegas;

public class EntryPoint
{
    public void FromVegas(Vegas vegas)
    {
        DialogResult which = MessageBox.Show(
            "SandBox inventory (read-only).\n\n" +
            "It lists the plug-ins VEGAS offers and saves them to a JSON file you choose. " +
            "Nothing in VEGAS or the project is changed, and nothing is sent anywhere.\n\n" +
            "Also list the effects used in the open project (with OFX parameter names)?",
            "SandBox inventory", MessageBoxButtons.YesNoCancel, MessageBoxIcon.Question);
        if (which == DialogResult.Cancel) return;

        SaveFileDialog save = new SaveFileDialog();
        save.Title = "Save the SandBox inventory";
        save.Filter = "JSON (*.json)|*.json";
        save.FileName = "sandbox-vegas-inventory.json";
        save.OverwritePrompt = true;
        if (save.ShowDialog() != DialogResult.OK) return;

        Inventory inv = new Inventory();
        string json = inv.Collect(vegas, which == DialogResult.Yes);
        File.WriteAllText(save.FileName, json, new UTF8Encoding(false));
        MessageBox.Show(
            "Saved " + inv.PlugInCount + " plug-ins" +
            (which == DialogResult.Yes ? (" and " + inv.ProjectEffectCount + " effects used in the project") : "") +
            " to\n" + save.FileName,
            "SandBox inventory", MessageBoxButtons.OK, MessageBoxIcon.Information);
    }
}

/** The collection itself, kept apart from the dialogs so it can be exercised outside VEGAS. */
public class Inventory
{
    public const string Version = "2";
    const int MaxOccurrences = 64;
    const int MaxPlugIns = 20000;
    const int MaxPresets = 400;
    const int MaxDepth = 10;
    const int MaxParameters = 256;
    const int MaxChoices = 64;

    public int PlugInCount;
    public int ProjectEffectCount;

    readonly List<object> plugIns = new List<object>();
    readonly Dictionary<string, Dictionary<string, object>> byId = new Dictionary<string, Dictionary<string, object>>();

    public string Collect(object vegas, bool includeProject)
    {
        Dictionary<string, object> root = new Dictionary<string, object>();
        root["schema"] = "sandbox-vegas-inventory";
        root["version"] = Version;
        root["createdUtc"] = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture);
        root["vegasVersion"] = Str(Get(vegas, "Version"));

        List<object> roots = new List<object>();
        // Compositors: VEGAS 18's inventory found no root under the first two names, so other names are tried too.
        string[] names = { "VideoFX", "AudioFX", "Transitions", "Generators", "Compositors", "VideoCompositors", "CompositorFX", "VideoCompositorFX", "CompositeFX", "Composites" };
        foreach (string name in names)
        {
            object node = Get(vegas, name);
            Dictionary<string, object> r = new Dictionary<string, object>();
            r["root"] = name;
            r["present"] = node != null;
            roots.Add(r);
            if (node != null) Walk(node, name, "", 0);
        }
        root["roots"] = roots;
        // The Vegas object's property names, to find the compositor list where none of the names above exists.
        List<object> props = new List<object>();
        try { foreach (PropertyInfo pi in vegas.GetType().GetProperties(BindingFlags.Public | BindingFlags.Instance)) props.Add(pi.Name + ":" + pi.PropertyType.Name); } catch { }
        root["vegasProperties"] = props;
        root["plugIns"] = plugIns;
        PlugInCount = plugIns.Count;

        if (includeProject) root["project"] = Project(Get(vegas, "Project"));
        StringBuilder sb = new StringBuilder();
        Write(sb, root, 0);
        sb.Append('\n');
        return sb.ToString();
    }

    void Walk(object node, string rootName, string folder, int depth)
    {
        if (depth > MaxDepth || plugIns.Count >= MaxPlugIns) return;
        foreach (object child in Items(node, MaxPlugIns))
        {
            if (plugIns.Count >= MaxPlugIns) return;
            string name = Str(Get(child, "Name"));
            if (Bool(Get(child, "IsContainer")) == true)
            {
                Walk(child, rootName, folder.Length == 0 ? (name ?? "?") : folder + "/" + (name ?? "?"), depth + 1);
                continue;
            }
            string id = Str(Get(child, "UniqueID"));
            string key = rootName + "|" + (id ?? ("name:" + name));
            Dictionary<string, object> entry;
            if (byId.TryGetValue(key, out entry))
            {
                ((List<object>)entry["folders"]).Add(folder);
                continue;
            }
            entry = new Dictionary<string, object>();
            entry["root"] = rootName;
            entry["name"] = name;
            entry["uniqueId"] = id;
            entry["classId"] = Str(Get(child, "ClassID"));
            entry["isOFX"] = Bool(Get(child, "IsOFX"));
            entry["isAudio"] = Bool(Get(child, "IsAudio"));
            entry["isVideo"] = Bool(Get(child, "IsVideo"));
            List<object> folders = new List<object>();
            folders.Add(folder);
            entry["folders"] = folders;
            entry["presets"] = Names(Get(child, "Presets"), MaxPresets);
            byId[key] = entry;
            plugIns.Add(entry);
        }
    }

    object Project(object project)
    {
        Dictionary<string, object> p = new Dictionary<string, object>();
        if (project == null) { p["open"] = false; return p; }
        p["open"] = true;
        string path = Str(Get(project, "FilePath"));
        p["fileName"] = FileName(path);

        Dictionary<string, Dictionary<string, object>> effects = new Dictionary<string, Dictionary<string, object>>();
        List<object> effectList = new List<object>();
        List<object> tracks = new List<object>();
        int index = 0;
        foreach (object track in Items(Get(project, "Tracks"), 10000))
        {
            Dictionary<string, object> t = new Dictionary<string, object>();
            int ti = index;
            t["index"] = index++;
            t["name"] = Str(Get(track, "Name"));
            t["type"] = track == null ? null : track.GetType().Name;
            t["compositeMode"] = Str(Get(track, "CompositeMode"));
            t["parentCompositeMode"] = Str(Get(track, "ParentCompositeMode"));
            t["compositor"] = Compositor(Get(track, "Compositor"));
            t["parentCompositor"] = Compositor(Get(track, "ParentCompositor"));
            int trackFx = 0, events = 0, eventFx = 0;
            foreach (object fx in Items(Get(track, "Effects"), 1000)) { Effect(fx, "track", effects, effectList, ti, -1, trackFx); trackFx++; }
            foreach (object ev in Items(Get(track, "Events"), 100000))
            {
                int chain = 0;
                foreach (object fx in Items(Get(ev, "Effects"), 1000)) { Effect(fx, "event", effects, effectList, ti, events, chain++); eventFx++; }
                events++;
            }
            t["trackEffects"] = trackFx;
            t["events"] = events;
            t["eventEffects"] = eventFx;
            tracks.Add(t);
        }
        int outFx = 0;
        foreach (object fx in Items(Get(project, "VideoBus") == null ? null : Get(Get(project, "VideoBus"), "Effects"), 1000))
            Effect(fx, "output", effects, effectList, -1, -1, outFx++);
        // Bus tracks (the Master Bus first in VEGAS): what the API exposes of each, and their effects.
        List<object> buses = new List<object>();
        int bi = 0;
        foreach (object bus in Items(Get(project, "BusTracks"), 64))
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["index"] = bi;
            d["type"] = bus == null ? null : bus.GetType().Name;
            foreach (string n in new string[] { "Name", "Volume", "Mute", "Solo", "PanX", "PanY", "IsMaster" }) d[Lower(n)] = Value(Get(bus, n));
            int k = 0;
            foreach (object fx in Items(Get(bus, "Effects"), 1000)) Effect(fx, "bus", effects, effectList, bi, -1, k++);
            d["effects"] = k;
            buses.Add(d);
            bi++;
        }
        p["busTracks"] = buses;
        p["tracks"] = tracks;
        p["effects"] = effectList;
        return p;
    }

    object Compositor(object c)
    {
        if (c == null) return null;
        object plugIn = Get(c, "PlugIn");
        Dictionary<string, object> d = new Dictionary<string, object>();
        d["name"] = Str(Get(plugIn, "Name"));
        d["uniqueId"] = Str(Get(plugIn, "UniqueID"));
        d["parameters"] = Parameters(Get(c, "OFXEffect"));
        return d;
    }

    void Effect(object fx, string place, Dictionary<string, Dictionary<string, object>> effects, List<object> list, int track, int ev, int chain)
    {
        if (fx == null) return;
        ProjectEffectCount++;
        object plugIn = Get(fx, "PlugIn");
        string id = Str(Get(plugIn, "UniqueID"));
        string name = Str(Get(plugIn, "Name"));
        string key = id ?? ("name:" + name);
        Dictionary<string, object> e;
        if (!effects.TryGetValue(key, out e))
        {
            e = new Dictionary<string, object>();
            e["name"] = name;
            e["uniqueId"] = id;
            e["isOFX"] = id == null ? (bool?)null : id.Contains("{Svfx:");
            e["count"] = 0;
            e["places"] = new List<object>();
            e["presets"] = new List<object>();
            e["withKeyframes"] = 0;
            e["parameters"] = null;
            e["occurrences"] = new List<object>();
            effects[key] = e;
            list.Add(e);
        }
        e["count"] = (int)e["count"] + 1;
        List<object> places = (List<object>)e["places"];
        if (!places.Contains(place)) places.Add(place);
        string preset = Str(Get(fx, "Preset"));
        List<object> presets = (List<object>)e["presets"];
        if (!string.IsNullOrEmpty(preset) && !presets.Contains(preset) && presets.Count < MaxPresets) presets.Add(preset);
        if (Count(Get(fx, "Keyframes"), 2) > 1) e["withKeyframes"] = (int)e["withKeyframes"] + 1;
        // Where it is: place, track index, event index on that track, position in its chain (capped).
        List<object> occ = (List<object>)e["occurrences"];
        if (occ.Count < MaxOccurrences)
        {
            Dictionary<string, object> o = new Dictionary<string, object>();
            o["place"] = place; o["track"] = track; o["event"] = ev; o["chain"] = chain;
            o["bypassed"] = Bool(Get(fx, "Bypass"));
            if (!string.IsNullOrEmpty(preset)) o["preset"] = preset;
            occ.Add(o);
        }
        // OFX parameter names and types, from the first instance that has them (non-OFX effects have none).
        if (e["parameters"] == null && e["isOFX"] is bool && (bool)e["isOFX"])
        {
            List<object> ps = Parameters(Get(fx, "OFXEffect"));
            if (ps != null && ps.Count > 0) e["parameters"] = ps;
        }
    }

    List<object> Parameters(object ofx)
    {
        if (ofx == null) return null;
        List<object> list = new List<object>();
        foreach (object prm in Items(Get(ofx, "Parameters"), MaxParameters))
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["name"] = Str(Get(prm, "Name"));
            d["label"] = Str(Get(prm, "Label"));
            d["type"] = Str(Get(prm, "ParameterType"));
            d["class"] = prm == null ? null : prm.GetType().Name;
            d["animated"] = Bool(Get(prm, "IsAnimated"));
            d["value"] = Value(Get(prm, "Value"));
            int keys = Count(Get(prm, "Keyframes"), 100000);
            if (keys > 0) d["keyframes"] = keys;
            List<object> choices = Names(Get(prm, "Choices"), MaxChoices);
            if (choices.Count > 0) d["choices"] = choices;
            list.Add(d);
        }
        return list;
    }

    // ---- reflection helpers: read-only property access, never a setter or a method with effects ----

    static object Get(object o, string name)
    {
        if (o == null) return null;
        try
        {
            PropertyInfo p = o.GetType().GetProperty(name, BindingFlags.Public | BindingFlags.Instance);
            if (p == null || !p.CanRead || p.GetIndexParameters().Length > 0) return null;
            return p.GetValue(o, null);
        }
        catch { return null; }
    }

    static IEnumerable<object> Items(object o, int max)
    {
        IEnumerable e = o as IEnumerable;
        if (e == null || o is string) yield break;
        IEnumerator it;
        try { it = e.GetEnumerator(); } catch { yield break; }
        int n = 0;
        while (n < max)
        {
            object current;
            try
            {
                if (!it.MoveNext()) yield break;
                current = it.Current;
            }
            catch { yield break; }
            n++;
            yield return current;
        }
    }

    static int Count(object o, int max)
    {
        int n = 0;
        foreach (object x in Items(o, max)) n++;
        return n;
    }

    static List<object> Names(object o, int max)
    {
        List<object> list = new List<object>();
        foreach (object x in Items(o, max))
        {
            string n = Str(Get(x, "Name")) ?? Str(x);
            if (n != null) list.Add(n);
        }
        return list;
    }

    /** The last part of a path (either separator), so no folder name (which may hold a user name) is written. */
    static string FileName(string path)
    {
        if (path == null) return null;
        int cut = Math.Max(path.LastIndexOf('\\'), path.LastIndexOf('/'));
        return cut < 0 ? path : path.Substring(cut + 1);
    }

    /** A value as JSON: simple values as they are; vectors and colors (X/Y/Z/W or R/G/B/A) as numbers; anything else as text. */
    static object Value(object v)
    {
        if (v == null || Simple(v)) return v;
        foreach (string[] parts in new string[][] { new string[] { "R", "G", "B", "A" }, new string[] { "X", "Y", "Z", "W" } })
        {
            List<object> nums = new List<object>();
            foreach (string n in parts)
            {
                object c = Get(v, n);
                if (c is double || c is float || c is int) nums.Add(Convert.ToDouble(c, CultureInfo.InvariantCulture));
                else if (c != null) { nums = null; break; }
            }
            if (nums != null && nums.Count >= 2) return nums;
        }
        return Str(v);
    }

    static string Lower(string s)
    {
        return s.Length == 0 ? s : char.ToLowerInvariant(s[0]) + s.Substring(1);
    }

    static bool Simple(object v)
    {
        return v is bool || v is int || v is long || v is double || v is float || v is string;
    }

    static string Str(object v)
    {
        if (v == null) return null;
        try
        {
            IFormattable f = v as IFormattable;
            return f != null && !(v is Enum) ? f.ToString(null, CultureInfo.InvariantCulture) : v.ToString();
        }
        catch { return null; }
    }

    static bool? Bool(object v)
    {
        if (v is bool) return (bool)v;
        return null;
    }

    // ---- a small JSON writer (no library) ----

    static void Write(StringBuilder sb, object v, int indent)
    {
        if (v == null) { sb.Append("null"); return; }
        if (v is bool) { sb.Append((bool)v ? "true" : "false"); return; }
        if (v is int || v is long) { sb.Append(Convert.ToString(v, CultureInfo.InvariantCulture)); return; }
        if (v is double || v is float)
        {
            double d = Convert.ToDouble(v, CultureInfo.InvariantCulture);
            if (double.IsNaN(d) || double.IsInfinity(d)) sb.Append("null");
            else sb.Append(d.ToString("R", CultureInfo.InvariantCulture));
            return;
        }
        string s = v as string;
        if (s != null) { Quote(sb, s); return; }
        Dictionary<string, object> map = v as Dictionary<string, object>;
        if (map != null)
        {
            sb.Append('{');
            bool first = true;
            foreach (KeyValuePair<string, object> kv in map)
            {
                sb.Append(first ? "\n" : ",\n");
                first = false;
                sb.Append(' ', (indent + 1) * 2);
                Quote(sb, kv.Key);
                sb.Append(": ");
                Write(sb, kv.Value, indent + 1);
            }
            if (!first) { sb.Append('\n'); sb.Append(' ', indent * 2); }
            sb.Append('}');
            return;
        }
        IList list = v as IList;
        if (list != null)
        {
            bool flat = true;
            foreach (object x in list) if (x is IDictionary || x is IList) { flat = false; break; }
            sb.Append('[');
            for (int i = 0; i < list.Count; i++)
            {
                if (flat) { if (i > 0) sb.Append(", "); }
                else { sb.Append(i > 0 ? ",\n" : "\n"); sb.Append(' ', (indent + 1) * 2); }
                Write(sb, list[i], indent + 1);
            }
            if (!flat && list.Count > 0) { sb.Append('\n'); sb.Append(' ', indent * 2); }
            sb.Append(']');
            return;
        }
        Quote(sb, Str(v) ?? "");
    }

    static void Quote(StringBuilder sb, string s)
    {
        sb.Append('"');
        foreach (char c in s)
        {
            switch (c)
            {
                case '"': sb.Append("\\\""); break;
                case '\\': sb.Append("\\\\"); break;
                case '\n': sb.Append("\\n"); break;
                case '\r': sb.Append("\\r"); break;
                case '\t': sb.Append("\\t"); break;
                default:
                    if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                    else sb.Append(c);
                    break;
            }
        }
        sb.Append('"');
    }
}
