"""The e-paper panel's daemon: a webhook that takes a finished PNG and shows it.

Nothing here renders. Home Assistant's TRMNL HA add-on screenshots and dithers
a dashboard on the other machine and POSTs the result; this package checks the
sender and the picture's size, keeps the newest one, and hands it to the panel
no more often than the panel should be refreshed. See docs/epaper.md.
"""
