#!/usr/bin/env python3
"""
Red-Blue Nim
============

A command line agent that plays the Red-Blue variant of Nim against a human
player, in both the standard and misere versions.

Game rules
----------
There are two piles of marbles (red and blue). On each turn a player picks one
pile and removes one or two marbles from it (only a move that is actually
possible may be chosen). If, at the start of a player's turn, either pile is
empty then the game is over:

    * standard version : the player whose turn it is LOSES.
    * misere   version : the player whose turn it is WINS.

The amount lost / won equals the value of the marbles that are still on the
table.  By default a red marble is worth 2 points and a blue marble is worth 3
points.  For example, if it is the computer's turn and there are 0 red marbles
and 3 blue marbles, the computer loses 9 points in the standard version (or
wins 9 points in the misere version).

Command line
------------
    red_blue_nim.py <num-red> <num-blue> [-r <value>] [-b <value>]
                    [-m] [-h] [-d <depth>]

    <num-red>, <num-blue>   required, the starting size of each pile
    -r <value>              value of a red  marble (default 2)
    -b <value>              value of a blue marble (default 3)
    -m                      misere version (standard if the flag is omitted)
    -h                      human plays first (computer first if omitted)
    -d <depth>              depth limit for the search (extra credit).  If the
                            flag is omitted the search runs to the end of the
                            game (unlimited depth).

The computer chooses its move with MinMax + Alpha-Beta pruning.
"""

import sys

# Move representation: a move is the tuple (pile, count) where pile is
# 'red' or 'blue' and count is 1 or 2.


def parse_args(argv):
    """Parse the command line into a settings dictionary.

    Manual parsing is used (instead of argparse) because the assignment reuses
    the ``-h`` flag for "human first" rather than for help, and because the
    flags do not follow argparse's conventions.
    """
    settings = {
        "num_red": None,
        "num_blue": None,
        "red_value": 2,
        "blue_value": 3,
        "misere": False,          # False -> standard, True -> misere
        "human_first": False,     # False -> computer first, True -> human first
        "depth": None,            # None -> unlimited (search to terminal)
    }

    positionals = []
    i = 0
    while i < len(argv):
        token = argv[i]
        if token == "-r":
            i += 1
            settings["red_value"] = int(argv[i])
        elif token == "-b":
            i += 1
            settings["blue_value"] = int(argv[i])
        elif token == "-d":
            i += 1
            settings["depth"] = int(argv[i])
        elif token == "-m":
            settings["misere"] = True
        elif token == "-h":
            settings["human_first"] = True
        else:
            positionals.append(token)
        i += 1

    if len(positionals) < 2:
        usage_error("<num-red> and <num-blue> are required.")

    try:
        settings["num_red"] = int(positionals[0])
        settings["num_blue"] = int(positionals[1])
    except ValueError:
        usage_error("<num-red> and <num-blue> must be integers.")

    if settings["num_red"] < 0 or settings["num_blue"] < 0:
        usage_error("<num-red> and <num-blue> must be non-negative.")

    if settings["depth"] is not None and settings["depth"] <= 0:
        usage_error("<depth> must be a positive integer.")

    return settings


def usage_error(message):
    print("Error: " + message)
    print("Usage: red_blue_nim.py <num-red> <num-blue> [-r <value>] "
          "[-b <value>] [-m] [-h] [-d <depth>]")
    sys.exit(1)


def ordered_moves(red, blue, misere):
    """Return the list of legal moves in the required move-ordering order.

    Standard move ordering:
        pick 2 red, pick 2 blue, pick 1 red, pick 1 blue
    Misere move ordering is the inverse:
        pick 1 blue, pick 1 red, pick 2 blue, pick 2 red
    """
    standard_order = [("red", 2), ("blue", 2), ("red", 1), ("blue", 1)]
    order = list(reversed(standard_order)) if misere else standard_order

    pile_amount = {"red": red, "blue": blue}
    return [(pile, count) for (pile, count) in order
            if count <= pile_amount[pile]]


def apply_move(red, blue, move):
    """Return the (red, blue) pair that results from making ``move``."""
    pile, count = move
    if pile == "red":
        return red - count, blue
    return red, blue - count


def terminal_value(red, blue, computer_turn, settings):
    """Utility of a finished game from the computer's point of view.

    A positive number means the computer gains points, a negative number means
    the computer loses points.  ``computer_turn`` is True when the state is
    reached on the computer's turn (i.e. the computer is the one who would have
    to move but faces an empty pile).
    """
    points = red * settings["red_value"] + blue * settings["blue_value"]

    if not settings["misere"]:
        # Standard: the player to move loses.
        return -points if computer_turn else points
    else:
        # Misere: the player to move wins.
        return points if computer_turn else -points


def evaluate(red, blue, computer_turn, settings):
    """Heuristic evaluation used when the depth limit is reached (extra credit).

    See eval_function.txt for the full reasoning.  In short: being the player
    forced to move as a pile approaches empty is bad in the standard version
    (and good in the misere version).  The estimate is signed accordingly and
    scaled by how close the position is to ending and by the point value on the
    table, giving the search a gradient toward decisive, favourable states.
    """
    points = red * settings["red_value"] + blue * settings["blue_value"]

    # The smaller pile empties first, so it measures how close the game is to
    # ending.  A smaller value means a more decisive (more valuable) estimate.
    min_pile = min(red, blue)
    proximity = 1.0 / (1.0 + min_pile)

    base = points * proximity

    # In the standard version the player *to move* is at risk, so the estimate
    # is negative when it is the computer's turn and positive when it is the
    # human's turn.  The misere version flips this.
    if not settings["misere"]:
        estimate = -base if computer_turn else base
    else:
        estimate = base if computer_turn else -base

    return estimate


def minimax(red, blue, computer_turn, alpha, beta, depth, settings):
    """MinMax search with Alpha-Beta pruning.

    Returns the pair (value, best_move) where ``value`` is the computer's
    utility and ``best_move`` is the move that achieves it (None at a leaf).

    The computer is the MAX player; the human is the MIN player (the human is
    assumed to play so as to minimise the computer's score, which is the same
    as maximising the human's own score).
    """
    # Terminal test: the game is over when it is a player's turn and a pile is
    # empty.
    if red == 0 or blue == 0:
        return terminal_value(red, blue, computer_turn, settings), None

    # Depth limit (extra credit): fall back to the heuristic evaluation.
    if depth is not None and depth == 0:
        return evaluate(red, blue, computer_turn, settings), None

    next_depth = None if depth is None else depth - 1
    moves = ordered_moves(red, blue, settings["misere"])
    best_move = None

    if computer_turn:  # MAX
        value = float("-inf")
        for move in moves:
            nr, nb = apply_move(red, blue, move)
            child_value, _ = minimax(nr, nb, False, alpha, beta,
                                     next_depth, settings)
            if child_value > value:
                value = child_value
                best_move = move
            alpha = max(alpha, value)
            if alpha >= beta:
                break  # beta cut-off
        return value, best_move
    else:  # MIN (human)
        value = float("inf")
        for move in moves:
            nr, nb = apply_move(red, blue, move)
            child_value, _ = minimax(nr, nb, True, alpha, beta,
                                     next_depth, settings)
            if child_value < value:
                value = child_value
                best_move = move
            beta = min(beta, value)
            if alpha >= beta:
                break  # alpha cut-off
        return value, best_move


def move_text(move):
    pile, count = move
    marble = "marble" if count == 1 else "marbles"
    return "%d %s %s" % (count, pile, marble)


def get_human_move(red, blue, settings):
    """Prompt the human player for a legal move and return it."""
    legal = ordered_moves(red, blue, settings["misere"])
    legal_set = set(legal)

    print("Legal moves: " + ", ".join(move_text(m) for m in legal))
    while True:
        try:
            raw = input("Your move -- enter color (red/blue) and count (1/2), "
                        "e.g. 'red 2': ").strip().lower()
        except EOFError:
            print("\nNo input received; ending game.")
            sys.exit(1)

        parts = raw.split()
        if len(parts) != 2:
            print("Please enter a color and a count, e.g. 'blue 1'.")
            continue

        pile, count_str = parts[0], parts[1]
        if pile in ("r", "red"):
            pile = "red"
        elif pile in ("b", "blue"):
            pile = "blue"
        else:
            print("Color must be 'red' or 'blue'.")
            continue

        if count_str not in ("1", "2"):
            print("Count must be 1 or 2.")
            continue

        move = (pile, int(count_str))
        if move not in legal_set:
            print("That move is not legal in the current position. Try again.")
            continue

        return move


def show_state(red, blue):
    print("\nCurrent piles -> red: %d, blue: %d" % (red, blue))


def play(settings):
    red = settings["num_red"]
    blue = settings["num_blue"]
    computer_turn = not settings["human_first"]

    version = "misere" if settings["misere"] else "standard"
    first = "human" if settings["human_first"] else "computer"
    print("=" * 60)
    print("Red-Blue Nim (%s version)" % version)
    print("Starting piles -> red: %d, blue: %d" % (red, blue))
    print("Marble values  -> red: %d, blue: %d"
          % (settings["red_value"], settings["blue_value"]))
    print("First player   -> %s" % first)
    if settings["depth"] is not None:
        print("Search         -> depth-limited MinMax (depth = %d)"
              % settings["depth"])
    else:
        print("Search         -> full MinMax (search to end of game)")
    print("=" * 60)

    # Main game loop.  The game ends when, at the start of a player's turn,
    # either pile is empty.
    while True:
        if red == 0 or blue == 0:
            # It is ``computer_turn``'s player's turn and a pile is empty.
            end_game(red, blue, computer_turn, settings)
            return

        show_state(red, blue)

        if computer_turn:
            _, move = minimax(red, blue, True, float("-inf"), float("inf"),
                              settings["depth"], settings)
            print("Computer removes %s." % move_text(move))
            red, blue = apply_move(red, blue, move)
        else:
            move = get_human_move(red, blue, settings)
            print("You remove %s." % move_text(move))
            red, blue = apply_move(red, blue, move)

        computer_turn = not computer_turn


def end_game(red, blue, computer_turn, settings):
    """Announce the result once the game is over."""
    points = red * settings["red_value"] + blue * settings["blue_value"]

    # The player to move (computer_turn) faces the empty pile.
    if not settings["misere"]:
        loser_is_computer = computer_turn      # standard: player to move loses
    else:
        loser_is_computer = not computer_turn  # misere: player to move wins

    show_state(red, blue)
    print("\n" + "=" * 60)
    print("Game over!")
    print("Marbles remaining -> red: %d, blue: %d  (worth %d points)"
          % (red, blue, points))

    if loser_is_computer:
        print("The COMPUTER loses %d points." % points)
        print("The HUMAN wins with a score of %d." % points)
    else:
        print("The HUMAN loses %d points." % points)
        print("The COMPUTER wins with a score of %d." % points)
    print("=" * 60)


def main():
    settings = parse_args(sys.argv[1:])
    play(settings)


if __name__ == "__main__":
    main()
