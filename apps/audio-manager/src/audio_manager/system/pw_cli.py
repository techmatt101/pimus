"""The pw-cli surface: what pactl cannot reach on a node, written as PipeWire
holds it.

pactl sets a stream's per-channel volumes and nothing else. PipeWire keeps a
second, master volume beside them and plays the product of the two; the master
is the only one it can ramp sample by sample, and pactl can neither write it
nor see it. Both are properties of the stream's node, which pw-cli writes by
the node's PipeWire id.

A card's sink has a second mute in the same way: the one on its node, beside
the one on the card's port that pactl reads and normally writes (see
output.py for how the two come apart).
"""

from __future__ import annotations

from smartamp_audio import process


def set_gain(node: int, channels: int, gain: float, master: float) -> None:
    """Set the per-channel volumes and the master in one object. PipeWire
    applies an object in one step, so a pair whose product has not changed is
    not heard."""
    volumes = ", ".join([_number(gain)] * channels)
    _set_props(node, f"{{ channelVolumes: [{volumes}], volume: {_number(master)} }}")


def set_master(node: int, master: float) -> None:
    _set_props(node, f"{{ volume: {_number(master)} }}")


def ramp_master(node: int, master: float, samples: int, step_samples: int) -> None:
    """Take the master to a new value over `samples`, in steps of
    `step_samples`. The ramp is counted in samples because that is the only
    form PipeWire 1.4 honours: given the same ramp as a time it reports the
    new volume and goes on playing the old one."""
    _set_props(
        node,
        f"{{ volume: {_number(master)}, volumeRampSamples: {samples},"
        f" volumeRampStepSamples: {step_samples} }}",
    )


def clear_mute(node: int) -> None:
    """Unmute the node itself, whatever its card's port says."""
    _set_props(node, "{ mute: false }")


def _number(value: float) -> str:
    # Fixed point: 1% is a millionth of the amplitude, and an exponent is not
    # something to find out pw-cli's parser cannot read.
    return f"{value:.9f}"


def _set_props(node: int, props: str) -> None:
    result = process.run("pw-cli", "set-param", str(node), "Props", props)
    # pw-cli exits 0 whether or not the node took the object, and says what
    # went wrong (a node that has gone, say) only in what it prints.
    failure = next(
        (
            line
            for line in f"{result.stdout}\n{result.stderr}".splitlines()
            if line.startswith("Error:")
        ),
        None,
    )
    if failure is not None:
        raise RuntimeError(f"pw-cli set-param {node}: {failure}")
