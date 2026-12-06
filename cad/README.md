# Office amp CAD

The snap-fit office amp enclosure fits a **Raspberry Pi 4 Model B**, **HiFiBerry DAC2 ADC Pro**, and **HiFiBerry AAmp60**. It is three parts: a tub, a port carrier that rocks in on two tabs and snaps into a window at the top of the rear wall, and a flat lid that hooks into the carrier and snaps into a slot at the microSD end. The lid comes off while the ports and speaker wiring stay in place. This revision has not been printed yet.

[Print and assembly guide](raspberry-pi-4-model-b-hifiberry-dac2-adc-pro-aamp60/README.md) · [Bambu Studio print plate](raspberry-pi-4-model-b-hifiberry-dac2-adc-pro-aamp60/models/raspberry-pi-4-model-b-hifiberry-dac2-adc-pro-aamp60.3mf)

Run `make cad` to rebuild it from its `case.py`: the STLs, STEP and print project in `models/`, and the pictures in `images/`. It stops if a fit check fails or the plate does not slice cleanly. [`tools/cad`](../tools/README.md#cad) has the two scripts behind it.
