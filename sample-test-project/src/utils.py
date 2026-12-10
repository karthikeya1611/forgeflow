# Static-analysis test fixture only — do not execute.
import hashlib
import pickle
import subprocess
import yaml


def run_tool(target_arg):
    command = "echo " + str(target_arg)
    return subprocess.run(command, shell=True, check=False)


def parse_config(raw_yaml):
    return yaml.load(raw_yaml)


def deserialize_payload(raw_bytes):
    return pickle.loads(raw_bytes)


def legacy_digest(text):
    return hashlib.md5(text.encode("utf-8")).hexdigest()
