// SandBox's interface to Signalsmith Stretch (third_party/, MIT), compiled to
// WebAssembly by build.sh. Each instance processes one stream offline: the
// caller writes planar input into the instance's buffers and reads planar
// output back. The random engine has a fixed seed, so equal input gives equal
// output in playback and export.
//
// SPDX-License-Identifier: GPL-3.0-or-later

#include "signalsmith-stretch/signalsmith-stretch.h"

#include <vector>

#define EXPORT(name) extern "C" __attribute__((export_name(#name)))

namespace {

using Stretch = signalsmith::stretch::SignalsmithStretch<float>;

struct Planar {
	float *data;
	int stride;
	float *operator[](int c) const { return data + c * stride; }
};

struct Instance {
	Stretch stretch{20261205L};
	int channels = 0;
	int capacity = 0;
	std::vector<float> input, output;
	Planar in() { return {input.data(), capacity}; }
	Planar out() { return {output.data(), capacity}; }
};

} // namespace

EXPORT(ss_create) Instance *ss_create(int channels, int blockSamples, int intervalSamples) {
	auto *s = new Instance();
	s->channels = channels;
	s->stretch.configure(channels, blockSamples, intervalSamples, false);
	return s;
}

EXPORT(ss_destroy) void ss_destroy(Instance *s) { delete s; }

/** Makes room for `capacity` frames per channel in both buffers; returns the planar input buffer. */
EXPORT(ss_input) float *ss_input(Instance *s, int capacity) {
	if (capacity > s->capacity) {
		s->capacity = capacity;
		s->input.assign(size_t(capacity) * s->channels, 0.0f);
		s->output.assign(size_t(capacity) * s->channels, 0.0f);
	}
	return s->input.data();
}

EXPORT(ss_output) float *ss_output(Instance *s) { return s->output.data(); }
EXPORT(ss_capacity) int ss_capacity(Instance *s) { return s->capacity; }
EXPORT(ss_input_latency) int ss_input_latency(Instance *s) { return s->stretch.inputLatency(); }
EXPORT(ss_output_latency) int ss_output_latency(Instance *s) { return s->stretch.outputLatency(); }
EXPORT(ss_reset) void ss_reset(Instance *s) { s->stretch.reset(); }

EXPORT(ss_set_transpose) void ss_set_transpose(Instance *s, float factor, float tonalityLimit) {
	s->stretch.setTransposeFactor(factor, tonalityLimit);
}

/** Moves the formants by `factor`; with `keep`, from where they are in the input, whatever the transposition (0.3.4). */
EXPORT(ss_set_formant) void ss_set_formant(Instance *s, float factor, int keep) {
	s->stretch.setFormantFactor(factor, keep != 0);
}

EXPORT(ss_seek) void ss_seek(Instance *s, int inputSamples) {
	s->stretch.seek(s->in(), inputSamples, 1.0);
}

EXPORT(ss_process) void ss_process(Instance *s, int inputSamples, int outputSamples) {
	s->stretch.process(s->in(), inputSamples, s->out(), outputSamples);
}

EXPORT(ss_flush) void ss_flush(Instance *s, int outputSamples) {
	s->stretch.flush(s->out(), outputSamples, 1.0f);
}
