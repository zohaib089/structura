import json
from helpers import total


def main():
    print(json.dumps({"total": total([1, 2, 3])}))


if __name__ == "__main__":
    main()
