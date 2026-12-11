from __future__ import annotations

import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[3]
ROLE = ROOT / "ansible/roles/smartamp"
INVENTORY = ROOT / "ansible/inventory/group_vars/all.yml"


class EpaperDeploymentTests(unittest.TestCase):
    def test_the_webhook_never_starts_without_its_token_file(self) -> None:
        unit = (ROLE / "templates/smartamp-epaper.service.j2").read_text()
        self.assertIn("EnvironmentFile={{ smartamp_secrets_file }}", unit)
        self.assertNotIn("EnvironmentFile=-", unit)
        self.assertIn("SupplementaryGroups=gpio spi", unit)
        self.assertIn("-m epaper ", unit)

    def test_the_config_template_writes_every_key_the_daemon_reads(self) -> None:
        template = (ROLE / "templates/epaper.json.j2").read_text()
        source = (ROOT / "apps/epaper/src/epaper/config.py").read_text()
        read = set(re.findall(r'raw(?:\.get\(|\[)"([a-z_]+)"', source))
        read |= set(re.findall(r'pins\["([a-z_]+)"\]', source))
        read.discard("max_bytes")
        self.assertTrue(read)
        for key in sorted(read):
            with self.subTest(key=key):
                self.assertIn(f'"{key}"', template)

    def test_every_epaper_setting_the_role_reads_has_a_documented_default(self) -> None:
        inventory = INVENTORY.read_text()
        used: set[str] = set()
        for path in ROLE.rglob("*"):
            if path.is_file() and path.suffix in {".yml", ".j2"}:
                used |= set(re.findall(r"(?<![a-z_])(epaper_[a-z_]+)", path.read_text()))
        self.assertIn("epaper_board", used)
        for name in sorted(used):
            with self.subTest(setting=name):
                self.assertRegex(inventory, rf"(?m)^{name}:")

    def test_the_amp100_claims_the_line_the_panel_reads_busy_on(self) -> None:
        # The clash preflight exists to catch: if either row stops saying so,
        # an Amp100 unit would stop being told to rewire.
        boards = (ROLE / "vars/boards.yml").read_text()
        amp100 = boards[boards.index("  amp100:"):]
        claims = re.search(r"gpio_claims: \[([0-9, ]+)\]", amp100)
        assert claims is not None
        self.assertIn("17", [line.strip() for line in claims.group(1).split(",")])
        self.assertIn("busy: 17", boards[boards.index("smartamp_epaper_boards:"):])
        bedroom = (ROOT / "ansible/inventory/host_vars/bedroom-amp.yml").read_text()
        self.assertRegex(bedroom, r"(?m)^epaper_pins:\n  busy: 26$")


if __name__ == "__main__":
    unittest.main()
