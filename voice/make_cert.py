# -*- coding: utf-8 -*-
"""生成本地 HTTPS 自签证书(certs/server.crt + certs/server.key)"""
import datetime
import ipaddress
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID

BASE = Path(__file__).resolve().parent
CERT_DIR = BASE / "certs"
CERT_DIR.mkdir(exist_ok=True)

LAN_IP = "172.17.114.114"
key = rsa.generate_private_key(public_exponent=65537, key_size=2048)

subject = x509.Name([
    x509.NameAttribute(NameOID.COUNTRY_NAME, "CN"),
    x509.NameAttribute(NameOID.ORGANIZATION_NAME, "LocalVoiceChat"),
    x509.NameAttribute(NameOID.COMMON_NAME, "127.0.0.1"),
])

cert = (
    x509.CertificateBuilder()
    .subject_name(subject)
    .issuer_name(subject)                      # 自签
    .public_key(key.public_key())
    .serial_number(x509.random_serial_number())
    .not_valid_before(datetime.datetime.utcnow() - datetime.timedelta(days=1))
    .not_valid_after(datetime.datetime.utcnow() + datetime.timedelta(days=3650))
    .add_extension(x509.SubjectAlternativeName([
        x509.DNSName("localhost"),
        x509.IPAddress(ipaddress.ip_address("127.0.0.1")),
        x509.IPAddress(ipaddress.ip_address(LAN_IP)),
    ]), critical=False)
    .add_extension(x509.BasicConstraints(ca=True, path_length=None), critical=True)
    .add_extension(x509.KeyUsage(
        digital_signature=True, key_cert_sign=True, key_encipherment=True,
        content_commitment=False, data_encipherment=False, key_agreement=False,
        encipher_only=False, decipher_only=False, crl_sign=False,
    ), critical=True)
    .add_extension(x509.ExtendedKeyUsage([x509.oid.ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
    .sign(key, hashes.SHA256())
)

(CERT_DIR / "server.key").write_bytes(key.private_bytes(
    encoding=serialization.Encoding.PEM,
    format=serialization.PrivateFormat.TraditionalOpenSSL,
    encryption_algorithm=serialization.NoEncryption(),
))
(CERT_DIR / "server.crt").write_bytes(cert.public_bytes(serialization.Encoding.PEM))
print("证书已生成:", CERT_DIR / "server.crt")
print("覆盖地址: 127.0.0.1 / localhost /", LAN_IP)
