// Builds a stand-in VEGAS, runs Inventory.Collect and prints the JSON (outside VEGAS only).
using System;
using System.Collections.Generic;
using ScriptPortal.Vegas;

public static class Run
{
    public static void Main()
    {
        PlugInNode legacy = new PlugInNode { Name = "VEGAS Deform", UniqueID = "{F4205AB4-E8C1-468F-9AD2-4FEB8DF04538}" };
        legacy.Presets.Add(new Preset { Name = "Compress Vertically" });
        PlugInNode ofx = new PlugInNode { Name = "VEGAS Linear Blur", UniqueID = "{Svfx:com.vegascreativesoftware:linearblur}" };
        ofx.Presets.Add(new Preset { Name = "Horizontal \"Medium\"" });
        PlugInNode folder = new PlugInNode { Name = "Blur", IsContainer = true };
        folder.Children.Add(ofx);
        PlugInNode all = new PlugInNode { Name = "All", IsContainer = true };
        all.Children.Add(legacy); all.Children.Add(ofx);
        PlugInNode video = new PlugInNode { Name = "Video FX", IsContainer = true };
        video.Children.Add(all); video.Children.Add(folder);
        PlugInNode comp = new PlugInNode { Name = "Compositors", IsContainer = true };
        comp.Children.Add(new PlugInNode { Name = "Custom", UniqueID = "{C8C5F00A-EA00-429D-8611-9B07E90692D1}" });

        Effect e1 = new Effect { PlugIn = ofx, Preset = "Horizontal Medium" };
        e1.ofx.Parameters.Add(new OFXParameter { Name = "Angle", Label = "Angle", ParameterType = OFXParameterType.Double, Value = 45.5 });
        e1.ofx.Parameters.Add(new OFXParameter { Name = "Mode", Label = "Mode", ParameterType = OFXParameterType.Choice, Value = 1, Choices = new List<Preset> { new Preset { Name = "A" }, new Preset { Name = "B" } } });
        // Version 2: vectors and colors as numbers, keyframe counts.
        e1.ofx.Parameters.Add(new OFXParameter { Name = "Center", Label = "Center", ParameterType = OFXParameterType.Double, Value = new OFXDouble2D { X = 0.25, Y = 0.75 }, Keyframes = new System.Collections.ArrayList { 1, 2, 3 } });
        e1.ofx.Parameters.Add(new OFXParameter { Name = "Color", Label = "Color", ParameterType = OFXParameterType.Double, Value = new OFXColor { R = 1, G = 0.5, B = 0, A = 1 } });
        Effect e2 = new Effect { PlugIn = legacy, Preset = "Compress Vertically" };
        e2.Keyframes.Add(1); e2.Keyframes.Add(2);
        VideoTrack t = new VideoTrack { CompositeMode = "Custom", Compositor = new Compositor { PlugIn = comp.Children[0] } };
        VideoEvent ev = new VideoEvent(); ev.Effects.Add(e1); ev.Effects.Add(e2); ev.Effects.Add(e2);
        t.Events.Add(ev); t.Effects.Add(e2);
        Project p = new Project { FilePath = @"C:\Users\someone\Private\Projects\sample.veg" };
        p.Tracks.Add(t);
        BusTrack master = new BusTrack { Name = "Master", Volume = 0.5, Mute = false };
        master.Effects.Add(new Effect { PlugIn = new PlugInNode { Name = "Reverb", UniqueID = "{607682E0-6E21-11D0-AEBC-00A0C9053912}" }, Bypass = true });
        p.BusTracks.Add(master);
        Vegas vegas = new Vegas { Version = "VEGAS Pro 18.0 (stand-in)", VideoFX = video, Compositors = comp, Project = p };

        Inventory inv = new Inventory();
        Console.Write(inv.Collect(vegas, true));
        Console.Error.WriteLine("plugIns=" + inv.PlugInCount + " effects=" + inv.ProjectEffectCount);
    }
}
