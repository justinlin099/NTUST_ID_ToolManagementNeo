// Tool Management Neo NFC reader — GPL-3.0-only
// Arduino Nano/Uno + MFRC522: SS=D10, RST=D9, buzzer=D4.
// Compatible with the original 9600-baud uppercase hexadecimal UID lines.
#include <SPI.h>
#include <MFRC522.h>
#include <string.h>

constexpr byte RST_PIN = 9;
constexpr byte SS_PIN = 10;
constexpr byte BUZZER_PIN = 4;
MFRC522 reader(SS_PIN, RST_PIN);
char command[32];
byte commandLength = 0;
unsigned long nextToneAt = 0;
byte tonesLeft = 0;
unsigned int toneFrequency = 0;
bool sounding = false;

void beep(unsigned int frequency, byte count) {
  noTone(BUZZER_PIN);
  toneFrequency = frequency;
  tonesLeft = count;
  sounding = false;
  nextToneAt = millis();
}

void updateBuzzer() {
  if (static_cast<long>(millis() - nextToneAt) < 0) return;
  if (sounding) {
    noTone(BUZZER_PIN);
    sounding = false;
    nextToneAt = millis() + 70;
  } else if (tonesLeft) {
    tone(BUZZER_PIN, toneFrequency);
    sounding = true;
    --tonesLeft;
    nextToneAt = millis() + 90;
  }
}

void announce() {
  Serial.println(F("STATUS:Ready"));
  Serial.println(F("STATUS:Firmware:Neo/1"));
}

void readCommands() {
  while (Serial.available()) {
    const char value = static_cast<char>(Serial.read());
    if (value == '\r') continue;
    if (value == '\n') {
      command[commandLength] = '\0';
      if (strcmp(command, "PING") == 0) announce();
      else if (strcmp(command, "BEEP:OK") == 0) beep(1800, 2);
      else if (strcmp(command, "BEEP:ERROR") == 0) beep(350, 3);
      commandLength = 0;
    } else if (commandLength < sizeof(command) - 1) {
      command[commandLength++] = value;
    } else {
      commandLength = 0;
    }
  }
}

void setup() {
  Serial.begin(9600);
  SPI.begin();
  reader.PCD_Init();
  beep(1300, 2);
  announce();
}

void loop() {
  updateBuzzer();
  readCommands();
  if (!reader.PICC_IsNewCardPresent() || !reader.PICC_ReadCardSerial()) return;
  for (byte i = 0; i < reader.uid.size; ++i) {
    if (reader.uid.uidByte[i] < 0x10) Serial.print('0');
    Serial.print(reader.uid.uidByte[i], HEX);
  }
  Serial.println();
  // One short beep means card detected. Two beeps are sent by the app only
  // after a binding, checkout or return has been committed successfully.
  beep(1100, 1);
  reader.PICC_HaltA();
  reader.PCD_StopCrypto1();
}
