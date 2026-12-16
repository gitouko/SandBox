/*
 * Stand-in classes with the property names SandBoxInventory.cs reads, so the
 * script can be compiled and exercised outside VEGAS (Mono's mcs or the .NET
 * SDK). They imitate shapes only: they are not VEGAS's API and prove nothing
 * about VEGAS's own behaviour.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
using System;
using System.Collections;
using System.Collections.Generic;

namespace ScriptPortal.Vegas
{
    public class Preset { public string Name { get; set; } }
    public class PlugInNode : IEnumerable
    {
        public string Name { get; set; }
        public string UniqueID { get; set; }
        public bool IsContainer { get; set; }
        public bool IsOFX { get { if (UniqueID != null && !UniqueID.Contains("Svfx")) throw new InvalidOperationException("IsOFX throws for non-OFX (as reported on the VEGAS forum)"); return true; } }
        public Guid ClassID { get { if (IsContainer || (UniqueID != null && UniqueID.Contains("Svfx"))) throw new InvalidOperationException("ClassID throws for OFX"); return new Guid(UniqueID.Trim('{', '}')); } }
        public List<Preset> Presets { get; set; }
        public List<PlugInNode> Children { get; set; }
        public PlugInNode() { Presets = new List<Preset>(); Children = new List<PlugInNode>(); }
        public IEnumerator GetEnumerator() { return Children.GetEnumerator(); }
    }
    public enum OFXParameterType { Double, Choice, Boolean }
    public class OFXParameter { public string Name { get; set; } public string Label { get; set; } public OFXParameterType ParameterType { get; set; } public bool IsAnimated { get; set; } public object Value { get; set; } public List<Preset> Choices { get; set; } public ArrayList Keyframes { get; set; } }
    // Shapes of VEGAS's vector and color values (version 1 wrote their type names).
    public class OFXDouble2D { public double X { get; set; } public double Y { get; set; } public override string ToString() { return "ScriptPortal.Vegas.OFXDouble2D"; } }
    public class OFXColor { public double R { get; set; } public double G { get; set; } public double B { get; set; } public double A { get; set; } public override string ToString() { return "ScriptPortal.Vegas.OFXColor"; } }
    public class OFXEffect { public OFXEffect() { Parameters = new List<OFXParameter>(); } public List<OFXParameter> Parameters { get; set; } }
    public class Effect
    {
        public PlugInNode PlugIn { get; set; }
        public string Preset { get; set; }
        public bool Bypass { get; set; }
        public ArrayList Keyframes { get; set; }
        public Effect() { Keyframes = new ArrayList(); }
        public OFXEffect OFXEffect { get { if (!PlugIn.UniqueID.Contains("Svfx")) throw new InvalidOperationException("not OFX"); return ofx; } }
        public OFXEffect ofx = new OFXEffect();
    }
    public class Compositor { public PlugInNode PlugIn { get; set; } }
    public class VideoEvent { public VideoEvent() { Effects = new List<Effect>(); } public List<Effect> Effects { get; set; } }
    public class VideoTrack { public string CompositeMode { get; set; } public Compositor Compositor { get; set; } public List<Effect> Effects { get; set; } public List<VideoEvent> Events { get; set; } public VideoTrack() { Effects = new List<Effect>(); Events = new List<VideoEvent>(); } }
    public class BusTrack { public string Name { get; set; } public double Volume { get; set; } public bool Mute { get; set; } public List<Effect> Effects { get; set; } public BusTrack() { Effects = new List<Effect>(); } }
    public class Project { public string FilePath { get; set; } public ArrayList Tracks { get; set; } public List<BusTrack> BusTracks { get; set; } public Project() { Tracks = new ArrayList(); BusTracks = new List<BusTrack>(); } }
    public class Vegas
    {
        public string Version { get; set; }
        public PlugInNode VideoFX { get; set; }
        public PlugInNode AudioFX { get; set; }
        public PlugInNode Transitions { get; set; }
        public PlugInNode Generators { get; set; }
        public PlugInNode Compositors { get; set; }
        public Project Project { get; set; }
    }
}
